import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { AppDatabase } from "../database/database.ts";
import { siteClientIdSchema } from "../sites/model.ts";
import {
  createSkuInputSchema,
  normalizeHostname,
  replaceHostnamesInputSchema,
  skuCodeSchema,
  updateSkuInputSchema,
  type SkuKind,
  type TenantSession,
  type TenantSku,
  type TenantUser,
} from "./model.ts";

export type TenantErrorCode =
  | "site_not_found"
  | "site_client_id_conflict"
  | "order_not_found"
  | "validation_failed"
  | "operation_conflict"
  | "invalid_credentials"
  | "auth_rate_limited"
  | "session_invalid";

export class TenantError extends Error {
  readonly code: TenantErrorCode;
  readonly retryAfterSeconds: number | undefined;
  constructor(code: TenantErrorCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "TenantError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const OTP_TTL_MS = 5 * 60_000;
const OTP_RESEND_MS = 60_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_OTP_PER_HOUR = 8;

interface SkuRow {
  sku_id: string;
  client_id: string;
  sku_code: string;
  name: string;
  amount_cents: number | bigint;
  kind: string;
  duration_days: number | bigint | null;
  site_name?: string | null;
  active: number | bigint;
  created_at: number | bigint;
  updated_at: number | bigint;
}

export class TenantStore {
  readonly #database: AppDatabase;
  readonly #clock: () => number;

  constructor(database: AppDatabase, clock: () => number = Date.now) {
    this.#database = database;
    this.#clock = clock;
  }

  resolveTenant(hostHeader: string | null | undefined, queryHostname?: string | null): string | null {
    const candidates = [
      queryHostname,
      hostHeader?.split(",")[0],
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const hostname = normalizeHostname(candidate);
      if (!hostname) continue;
      const row = this.#database.read((connection) =>
        connection
          .prepare(
            "SELECT h.client_id AS client_id FROM tenant_hostnames h JOIN sites s ON s.client_id = h.client_id WHERE h.hostname = ? AND s.deleted_at IS NULL",
          )
          .get(hostname) as { client_id: string } | undefined,
      );
      if (row) return row.client_id;
    }
    return null;
  }

  listHostnames(clientId: string): string[] {
    siteClientIdSchema.parse(clientId);
    return this.#database.read((connection) =>
      (
        connection
          .prepare("SELECT hostname FROM tenant_hostnames WHERE client_id = ? ORDER BY hostname")
          .all(clientId) as Array<{ hostname: string }>
      ).map((row) => row.hostname),
    );
  }

  replaceHostnames(clientId: string, input: unknown): string[] {
    siteClientIdSchema.parse(clientId);
    const parsed = replaceHostnamesInputSchema.parse(input);
    return this.#database.write((connection) => {
      const site = connection
        .prepare("SELECT client_id FROM sites WHERE client_id = ? AND deleted_at IS NULL")
        .get(clientId) as { client_id: string } | undefined;
      if (!site) throw new TenantError("site_not_found", "业务网站不存在");
      const unique = [...new Set(parsed.hostnames)];
      for (const hostname of unique) {
        const existing = connection
          .prepare("SELECT client_id FROM tenant_hostnames WHERE hostname = ?")
          .get(hostname) as { client_id: string } | undefined;
        if (existing && existing.client_id !== clientId) {
          throw new TenantError("site_client_id_conflict", "该域名已绑定其他网站");
        }
      }
      connection.prepare("DELETE FROM tenant_hostnames WHERE client_id = ?").run(clientId);
      const insert = connection.prepare(
        "INSERT INTO tenant_hostnames(hostname, client_id, created_at) VALUES (?, ?, ?)",
      );
      const now = this.#clock();
      for (const hostname of unique) insert.run(hostname, clientId, now);
      return unique.slice().sort();
    });
  }

  listSkus(clientId?: string, activeOnly = false): TenantSku[] {
    if (clientId) siteClientIdSchema.parse(clientId);
    return this.#database.read((connection) => {
      const columns = `sku.sku_id, sku.client_id, sku.sku_code, sku.name, sku.amount_cents, sku.kind, sku.duration_days, sku.active, sku.created_at, sku.updated_at,
              json_extract(site.configuration, '$.name') AS site_name`;
      const rows = (
        clientId
          ? connection
              .prepare(
                `SELECT ${columns}
                 FROM tenant_skus AS sku
                 LEFT JOIN sites AS site ON site.client_id = sku.client_id
                 WHERE sku.client_id = ? ${activeOnly ? "AND sku.active = 1" : ""}
                 ORDER BY sku.sku_code`,
              )
              .all(clientId)
          : connection
              .prepare(
                `SELECT ${columns}
                 FROM tenant_skus AS sku
                 LEFT JOIN sites AS site ON site.client_id = sku.client_id
                 ${activeOnly ? "WHERE sku.active = 1" : ""}
                 ORDER BY site_name, sku.client_id, sku.sku_code`,
              )
              .all()
      ) as unknown as SkuRow[];
      return rows.map(mapSku);
    });
  }

  /** Every live site, including those that do not have a SKU yet. */
  listSkuSites(): Array<{ client_id: string; name: string }> {
    return this.#database.read((connection) => {
      const rows = connection
        .prepare(
          `SELECT client_id, json_extract(configuration, '$.name') AS name
           FROM sites WHERE deleted_at IS NULL
           ORDER BY name, client_id`,
        )
        .all() as Array<{ client_id: string; name: string | null }>;
      return rows.map((row) => ({ client_id: row.client_id, name: row.name?.trim() || row.client_id }));
    });
  }

  /** SKUs for a public shop origin, matched by hostname binding or site return/notification origin. */
  listActiveSkusByOrigin(origin: string, activeOnly = true): TenantSku[] {
    let hostname = "";
    try {
      hostname = new URL(origin).hostname.toLowerCase();
    } catch {
      return [];
    }
    return this.#database.read((connection) => {
      const rows = connection
        .prepare(
          `SELECT sku.sku_id, sku.client_id, sku.sku_code, sku.name, sku.amount_cents, sku.kind, sku.duration_days, sku.active, sku.created_at, sku.updated_at,
                  json_extract(site.configuration, '$.name') AS site_name
           FROM tenant_skus AS sku
           JOIN sites AS site ON site.client_id = sku.client_id AND site.deleted_at IS NULL
           WHERE ${activeOnly ? "sku.active = 1 AND" : ""} (
             lower(json_extract(site.configuration, '$.notification_origin')) = lower(?)
             OR lower(json_extract(site.configuration, '$.return_origin')) = lower(?)
             OR sku.client_id IN (SELECT client_id FROM tenant_hostnames WHERE hostname = ?)
           )
           ORDER BY sku.sku_code`,
        )
        .all(origin, origin, hostname) as unknown as SkuRow[];
      return rows.map(mapSku);
    });
  }

  getSku(skuId: string, clientId?: string): TenantSku | null {
    return this.#database.read((connection) => {
      const row = (
        clientId
          ? connection
              .prepare(
                "SELECT sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at FROM tenant_skus WHERE sku_id = ? AND client_id = ?",
              )
              .get(skuId, clientId)
          : connection
              .prepare(
                "SELECT sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at FROM tenant_skus WHERE sku_id = ?",
              )
              .get(skuId)
      ) as unknown as SkuRow | undefined;
      return row ? mapSku(row) : null;
    });
  }

  createSku(clientId: string, input: unknown): TenantSku {
    siteClientIdSchema.parse(clientId);
    const parsed = createSkuInputSchema.parse(input);
    const now = this.#clock();
    const skuId = randomUUID();
    return this.#database.write((connection) => {
      const site = connection
        .prepare("SELECT client_id FROM sites WHERE client_id = ? AND deleted_at IS NULL")
        .get(clientId) as { client_id: string } | undefined;
      if (!site) throw new TenantError("site_not_found", "业务网站不存在");
      try {
        connection
          .prepare(
            `INSERT INTO tenant_skus(sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            skuId,
            clientId,
            parsed.sku_code,
            parsed.name,
            parsed.amount_cents,
            parsed.kind,
            parsed.duration_days ?? null,
            parsed.active ? 1 : 0,
            now,
            now,
          );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new TenantError("operation_conflict", "该网站已存在相同的 SKU 编码");
        }
        throw error;
      }
      return mapSku(
        connection
          .prepare(
            "SELECT sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at FROM tenant_skus WHERE sku_id = ?",
          )
          .get(skuId) as unknown as SkuRow,
      );
    });
  }

  updateSku(skuId: string, input: unknown, clientId?: string): TenantSku {
    const parsed = updateSkuInputSchema.parse(input);
    const now = this.#clock();
    return this.#database.write((connection) => {
      const current = (
        clientId
          ? connection
              .prepare("SELECT sku_id FROM tenant_skus WHERE sku_id = ? AND client_id = ?")
              .get(skuId, clientId)
          : connection.prepare("SELECT sku_id FROM tenant_skus WHERE sku_id = ?").get(skuId)
      ) as { sku_id: string } | undefined;
      if (!current) throw new TenantError("order_not_found", "SKU 不存在");
      connection
        .prepare(
          `UPDATE tenant_skus SET
            name = coalesce(?, name),
            amount_cents = coalesce(?, amount_cents),
            kind = coalesce(?, kind),
            duration_days = CASE WHEN ? = 1 THEN ? ELSE duration_days END,
            active = coalesce(?, active),
            updated_at = ?
           WHERE sku_id = ?`,
        )
        .run(
          parsed.name ?? null,
          parsed.amount_cents ?? null,
          parsed.kind ?? null,
          parsed.duration_days === undefined ? 0 : 1,
          parsed.duration_days ?? null,
          parsed.active === undefined ? null : parsed.active ? 1 : 0,
          now,
          skuId,
        );
      return mapSku(
        connection
          .prepare(
            "SELECT sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at FROM tenant_skus WHERE sku_id = ?",
          )
          .get(skuId) as unknown as SkuRow,
      );
    });
  }

  deleteSku(skuId: string, clientId?: string): void {
    this.#database.write((connection) => {
      const current = (
        clientId
          ? connection.prepare("SELECT sku_id FROM tenant_skus WHERE sku_id = ? AND client_id = ?").get(skuId, clientId)
          : connection.prepare("SELECT sku_id FROM tenant_skus WHERE sku_id = ?").get(skuId)
      ) as { sku_id: string } | undefined;
      if (!current) throw new TenantError("order_not_found", "SKU 不存在");
      connection.prepare("DELETE FROM tenant_order_skus WHERE sku_id = ?").run(skuId);
      connection.prepare("DELETE FROM tenant_skus WHERE sku_id = ?").run(skuId);
    });
  }

  findActiveSkuByCode(clientId: string, skuCode: string): TenantSku | null {
    siteClientIdSchema.parse(clientId);
    const code = skuCodeSchema.parse(skuCode);
    return this.#database.read((connection) => {
      const row = connection
        .prepare(
          `SELECT sku_id, client_id, sku_code, name, amount_cents, kind, duration_days, active, created_at, updated_at
           FROM tenant_skus WHERE client_id = ? AND sku_code = ? AND active = 1`,
        )
        .get(clientId, code) as unknown as SkuRow | undefined;
      return row ? mapSku(row) : null;
    });
  }

  issueOtp(clientId: string, phone: string): { code: string; expiresAt: number } {
    siteClientIdSchema.parse(clientId);
    const now = this.#clock();
    return this.#database.write((connection) => {
      const last = connection
        .prepare(
          "SELECT created_at AS created_at FROM tenant_otp_challenges WHERE client_id = ? AND phone = ? ORDER BY created_at DESC LIMIT 1",
        )
        .get(clientId, phone) as { created_at: number | bigint } | undefined;
      if (last && now - Number(last.created_at) < OTP_RESEND_MS) {
        const retry = Math.ceil((OTP_RESEND_MS - (now - Number(last.created_at))) / 1000);
        throw new TenantError("auth_rate_limited", "验证码发送过于频繁，请稍后重试", Math.max(1, retry));
      }
      const recent = connection
        .prepare(
          "SELECT count(*) AS total FROM tenant_otp_challenges WHERE client_id = ? AND phone = ? AND created_at >= ?",
        )
        .get(clientId, phone, now - 60 * 60_000) as { total: number | bigint };
      if (Number(recent.total) >= MAX_OTP_PER_HOUR) {
        throw new TenantError("auth_rate_limited", "验证码发送次数过多，请一小时后再试", 3600);
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const expiresAt = now + OTP_TTL_MS;
      connection
        .prepare(
          `INSERT INTO tenant_otp_challenges(challenge_id, client_id, phone, code_digest, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(randomUUID(), clientId, phone, otpDigest(clientId, phone, code), expiresAt, now);
      return { code, expiresAt };
    });
  }

  verifyOtp(clientId: string, phone: string, code: string): TenantUser {
    siteClientIdSchema.parse(clientId);
    const now = this.#clock();
    return this.#database.write((connection) => {
      const challenge = connection
        .prepare(
          `SELECT challenge_id AS challenge_id, code_digest AS code_digest, expires_at AS expires_at
           FROM tenant_otp_challenges
           WHERE client_id = ? AND phone = ? AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(clientId, phone) as
        | { challenge_id: string; code_digest: string; expires_at: number | bigint }
        | undefined;
      if (!challenge || Number(challenge.expires_at) < now) {
        throw new TenantError("invalid_credentials", "验证码无效或已过期");
      }
      if (challenge.code_digest !== otpDigest(clientId, phone, code)) {
        throw new TenantError("invalid_credentials", "验证码无效或已过期");
      }
      connection
        .prepare("UPDATE tenant_otp_challenges SET consumed_at = ? WHERE challenge_id = ?")
        .run(now, challenge.challenge_id);
      const existing = connection
        .prepare(
          "SELECT user_id AS user_id, client_id AS client_id, phone AS phone, created_at AS created_at FROM tenant_users WHERE client_id = ? AND phone = ?",
        )
        .get(clientId, phone) as
        | { user_id: string; client_id: string; phone: string; created_at: number | bigint }
        | undefined;
      if (existing) {
        return {
          user_id: existing.user_id,
          client_id: existing.client_id,
          phone: existing.phone,
          created_at: Number(existing.created_at),
        };
      }
      const userId = randomUUID();
      connection
        .prepare("INSERT INTO tenant_users(user_id, client_id, phone, created_at) VALUES (?, ?, ?, ?)")
        .run(userId, clientId, phone, now);
      return { user_id: userId, client_id: clientId, phone, created_at: now };
    });
  }

  createSession(user: TenantUser): TenantSession {
    const now = this.#clock();
    const token = `ph1_${randomBytes(32).toString("base64url")}`;
    const sessionId = randomUUID();
    const expiresAt = now + SESSION_TTL_MS;
    this.#database.write((connection) => {
      connection
        .prepare(
          `INSERT INTO tenant_sessions(session_id, user_id, token_digest, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(sessionId, user.user_id, sessionDigest(token), expiresAt, now);
    });
    return {
      session_id: sessionId,
      user_id: user.user_id,
      client_id: user.client_id,
      phone: user.phone,
      token,
      expires_at: expiresAt,
    };
  }

  authenticate(token: string | undefined): TenantUser | null {
    if (!token || !token.startsWith("ph1_")) return null;
    const now = this.#clock();
    return this.#database.read((connection) => {
      const row = connection
        .prepare(
          `SELECT u.user_id AS user_id, u.client_id AS client_id, u.phone AS phone, u.created_at AS created_at, s.expires_at AS expires_at
           FROM tenant_sessions s JOIN tenant_users u ON u.user_id = s.user_id
           WHERE s.token_digest = ?`,
        )
        .get(sessionDigest(token)) as
        | { user_id: string; client_id: string; phone: string; created_at: number | bigint; expires_at: number | bigint }
        | undefined;
      if (!row || Number(row.expires_at) < now) return null;
      return {
        user_id: row.user_id,
        client_id: row.client_id,
        phone: row.phone,
        created_at: Number(row.created_at),
      };
    });
  }

  revokeSession(token: string | undefined): void {
    if (!token) return;
    this.#database.write((connection) => {
      connection.prepare("DELETE FROM tenant_sessions WHERE token_digest = ?").run(sessionDigest(token));
    });
  }

  attachOrderSku(orderId: string, sku: TenantSku, userId: string | null): void {
    const now = this.#clock();
    this.#database.write((connection) => {
      connection
        .prepare(
          `INSERT INTO tenant_order_skus(order_id, sku_id, user_id, kind, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(order_id) DO UPDATE SET sku_id = excluded.sku_id, user_id = excluded.user_id, kind = excluded.kind`,
        )
        .run(orderId, sku.sku_id, userId, sku.kind, now);
    });
  }
}

function mapSku(row: SkuRow): TenantSku {
  return {
    sku_id: row.sku_id,
    client_id: row.client_id,
    sku_code: row.sku_code,
    name: row.name,
    amount_cents: Number(row.amount_cents),
    kind: row.kind as SkuKind,
    duration_days: row.duration_days == null ? null : Number(row.duration_days),
    site_name: row.site_name == null ? null : String(row.site_name),
    active: Number(row.active) === 1,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

function otpDigest(clientId: string, phone: string, code: string): string {
  return createHash("sha256")
    .update(`perpay:otp:v1\0${clientId}\0${phone}\0${code}`, "utf8")
    .digest("hex");
}

function sessionDigest(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}
