import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type { AppDatabase } from "../database/database.ts";
import type { CheckoutStatus, PaymentStatus } from "../orders/model.ts";

export const SHOP_STATUSES = [
  "queued",
  "paying",
  "paid",
  "minted",
  "redeemed",
  "closed",
  "risk",
] as const;

export const REVIEW_STATUSES = ["pending", "approved"] as const;

/** Money-received shop states. Admin 应用订单 defaults to this set. */
export const RECEIVED_SHOP_STATUSES = ["paid", "minted", "redeemed"] as const;

export type ShopStatus = (typeof SHOP_STATUSES)[number];
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export type ShopOrigin = "perpay" | "qnq_history";

const SHOP_STATUS_SET = new Set<string>(SHOP_STATUSES);

export const SHOP_STATUS_LABELS: Record<ShopStatus, string> = {
  queued: "待支付",
  paying: "收款中",
  paid: "已收款",
  minted: "已发卡",
  redeemed: "已兑换",
  closed: "已关闭",
  risk: "风控",
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "审核中",
  approved: "审核通过",
};

const ALLOWED_TRANSITIONS: Record<ShopStatus, readonly ShopStatus[]> = {
  queued: ["paying", "paid", "closed", "risk"],
  paying: ["paid", "closed", "risk"],
  paid: ["minted", "redeemed", "closed", "risk"],
  minted: ["redeemed", "closed", "risk"],
  redeemed: ["closed"],
  risk: ["paying", "paid", "closed"],
  closed: [],
};

export const shopStatusPatchSchema = z
  .object({
    shop_status: z.enum(SHOP_STATUSES).optional(),
    apple_processing: z.boolean().optional(),
    review_status: z.enum(REVIEW_STATUSES).optional(),
    display_code_suffix: z
      .string()
      .trim()
      .max(8)
      .regex(/^[A-Z0-9]*$/)
      .nullable()
      .optional(),
    display_code: z
      .string()
      .trim()
      .max(32)
      .regex(/^[A-Z0-9-]*$/)
      .nullable()
      .optional(),
    display_udid: z
      .string()
      .trim()
      .max(64)
      .regex(/^[0-9A-Fa-f-]*$/)
      .nullable()
      .optional(),
    shop_note: z.string().trim().max(200).nullable().optional(),
  })
  .refine(
    (value) =>
      value.shop_status !== undefined ||
      value.apple_processing !== undefined ||
      value.review_status !== undefined ||
      value.display_code_suffix !== undefined ||
      value.display_code !== undefined ||
      value.display_udid !== undefined ||
      value.shop_note !== undefined,
    { message: "至少需要一个可更新字段" },
  );

export type ShopStatusPatch = z.infer<typeof shopStatusPatchSchema>;

export interface ShopOrderRow {
  readonly order_id: string;
  readonly api_client_id: string;
  readonly merchant_order_no: string;
  readonly product_name: string;
  readonly requested_amount_cents: number;
  readonly payable_amount_cents: number;
  readonly received_amount_cents: number | null;
  readonly payment_status: PaymentStatus;
  readonly checkout_status: CheckoutStatus;
  readonly shop_status: ShopStatus;
  readonly shop_status_source: "derived" | "manual";
  readonly origin: ShopOrigin;
  readonly apple_processing: boolean;
  readonly review_status: ReviewStatus;
  readonly display_code: string | null;
  readonly display_code_suffix: string | null;
  readonly display_udid: string | null;
  readonly shop_note: string | null;
  readonly checkout_url: string | null;
  readonly created_at: string;
  readonly expires_at: string;
  readonly closed_at: string | null;
  readonly allowed_transitions: readonly ShopStatus[];
}

export function deriveShopStatus(input: {
  readonly paymentStatus: PaymentStatus;
  readonly checkoutStatus: CheckoutStatus;
  readonly expiresAt: number;
  readonly now: number;
}): ShopStatus {
  if (input.paymentStatus === "DISPUTED") return "risk";
  if (input.paymentStatus === "CONFIRMED") return "paid";
  if (input.checkoutStatus === "OPEN" && input.expiresAt > input.now) return "paying";
  return "closed";
}

export function normalizeDisplayUdid(udid: string | null | undefined): string | null {
  if (!udid) return null;
  const compact = udid.toUpperCase().replaceAll(/[^0-9A-F]/g, "");
  if (compact.length < 8 || compact.length > 64) return null;
  if (compact.length === 24) return `${compact.slice(0, 8)}-${compact.slice(8)}`;
  return compact;
}

export function allowedTransitions(status: ShopStatus): readonly ShopStatus[] {
  return ALLOWED_TRANSITIONS[status];
}

export function normalizeQnqProductName(name: string | null | undefined): string {
  const raw = (name ?? "全能签").trim().slice(0, 128) || "全能签";
  return raw.replaceAll("全能签尝鲜版", "全能签40天");
}

export function normalizeDisplayCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const compact = code.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
  if (compact.length < 1) return null;
  if (compact.startsWith("QNQ") && compact.length === 15) {
    return `QNQ-${compact.slice(3, 7)}-${compact.slice(7, 11)}-${compact.slice(11, 15)}`;
  }
  return compact.slice(0, 32);
}

export function displayCodeSuffix(code: string | null | undefined): string | null {
  if (!code) return null;
  const compact = code.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
  if (compact.length < 1) return null;
  return compact.slice(-4);
}

function iso(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Date(value).toISOString();
}

function publicCheckoutUrl(publicOrigin: string, orderId: string): string {
  return `${publicOrigin.replace(/\/+$/, "")}/api/admin/v1/orders/${encodeURIComponent(orderId)}/checkout`;
}

const SHOP_ORDER_COLUMNS = `
           COALESCE(o.order_id, s.order_id) AS order_id,
           COALESCE(o.api_client_id, s.history_api_client_id) AS api_client_id,
           COALESCE(o.merchant_order_no, s.history_merchant_order_no) AS merchant_order_no,
           COALESCE(o.product_name, s.history_product_name) AS product_name,
           COALESCE(o.requested_amount_cents, s.history_requested_amount_cents) AS requested_amount_cents,
           COALESCE(o.payable_amount_cents, s.history_requested_amount_cents) AS payable_amount_cents,
           o.received_amount_cents AS received_amount_cents,
           COALESCE(o.payment_status, 'UNPAID') AS payment_status,
           COALESCE(o.checkout_status, 'CLOSED') AS checkout_status,
           COALESCE(o.expires_at, s.history_created_at) AS expires_at,
           COALESCE(o.created_at, s.history_created_at) AS created_at,
           s.shop_status AS overlay_shop_status,
           s.apple_processing,
           s.review_status,
           s.display_code,
           s.display_code_suffix,
           s.display_udid,
           s.shop_note,
           s.closed_at AS overlay_closed_at,
           COALESCE(s.source, 'perpay') AS source`;

interface ListedRow {
  order_id: string;
  api_client_id: string;
  merchant_order_no: string;
  product_name: string;
  requested_amount_cents: number | bigint;
  payable_amount_cents: number | bigint;
  received_amount_cents: number | bigint | null;
  payment_status: PaymentStatus;
  checkout_status: CheckoutStatus;
  expires_at: number | bigint;
  created_at: number | bigint;
  overlay_shop_status: string | null;
  apple_processing: number | bigint | null;
  review_status: string | null;
  display_code: string | null;
  display_code_suffix: string | null;
  display_udid: string | null;
  shop_note: string | null;
  overlay_closed_at: number | bigint | null;
  source: string | null;
}

function projectRow(row: ListedRow, now: number, publicOrigin: string): ShopOrderRow {
  const origin: ShopOrigin = row.source === "qnq_history" ? "qnq_history" : "perpay";
  const overlay = row.overlay_shop_status && SHOP_STATUS_SET.has(row.overlay_shop_status)
    ? (row.overlay_shop_status as ShopStatus)
    : null;
  const derived = deriveShopStatus({
    paymentStatus: row.payment_status,
    checkoutStatus: row.checkout_status,
    expiresAt: Number(row.expires_at),
    now,
  });
  let shopStatus: ShopStatus;
  if (row.payment_status === "CONFIRMED") {
    shopStatus = overlay === "minted" || overlay === "redeemed" || overlay === "risk"
      ? overlay
      : "paid";
  } else if (row.payment_status === "DISPUTED") {
    shopStatus = overlay && overlay !== "closed" ? overlay : "risk";
  } else {
    shopStatus = overlay ?? derived;
  }
  return {
    order_id: row.order_id,
    api_client_id: row.api_client_id,
    merchant_order_no: row.merchant_order_no,
    product_name: normalizeQnqProductName(row.product_name),
    requested_amount_cents: Number(row.requested_amount_cents),
    payable_amount_cents: Number(row.payable_amount_cents),
    received_amount_cents:
      row.received_amount_cents === null ? null : Number(row.received_amount_cents),
    payment_status: row.payment_status,
    checkout_status: row.checkout_status,
    shop_status: shopStatus,
    shop_status_source: overlay ? "manual" : "derived",
    origin,
    apple_processing: Number(row.apple_processing ?? 0) === 1,
    review_status: row.review_status === "approved" ? "approved" : "pending",
    display_code: row.display_code ?? (row.display_code_suffix ? row.display_code_suffix : null),
    display_code_suffix: row.display_code_suffix,
    display_udid: row.display_udid,
    shop_note: row.shop_note,
    checkout_url: origin === "qnq_history" ? null : publicCheckoutUrl(publicOrigin, row.order_id),
    created_at: iso(Number(row.created_at))!,
    expires_at: iso(Number(row.expires_at))!,
    closed_at: iso(row.overlay_closed_at === null || row.overlay_closed_at === undefined
      ? null
      : Number(row.overlay_closed_at)),
    allowed_transitions: allowedTransitions(shopStatus),
  };
}

function listWhere(
  alias: "payment" | "history",
  input: { readonly apiClientId?: string; readonly q?: string },
): { readonly sql: string; readonly parameters: Array<string | number> } {
  const where = ["1 = 1"];
  const parameters: Array<string | number> = [];
  if (input.apiClientId) {
    where.push(alias === "payment" ? "o.api_client_id = ?" : "s.history_api_client_id = ?");
    parameters.push(input.apiClientId);
  }
  if (input.q) {
    const pattern = `%${input.q.replaceAll("%", "").replaceAll("_", "")}%`;
    const compact = input.q.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
    const compactPattern = compact ? `%${compact}%` : pattern;
    if (alias === "payment") {
      where.push(`(
        o.merchant_order_no LIKE ? OR o.product_name LIKE ? OR o.order_id LIKE ?
        OR s.display_code LIKE ? OR s.display_code_suffix LIKE ?
        OR REPLACE(COALESCE(s.display_code, ''), '-', '') LIKE ?
        OR s.display_udid LIKE ? OR REPLACE(COALESCE(s.display_udid, ''), '-', '') LIKE ?
      )`);
    } else {
      where.push(`(
        s.history_merchant_order_no LIKE ? OR s.history_product_name LIKE ? OR s.order_id LIKE ?
        OR s.display_code LIKE ? OR s.display_code_suffix LIKE ?
        OR REPLACE(COALESCE(s.display_code, ''), '-', '') LIKE ?
        OR s.display_udid LIKE ? OR REPLACE(COALESCE(s.display_udid, ''), '-', '') LIKE ?
      )`);
    }
    parameters.push(pattern, pattern, pattern, pattern, pattern, compactPattern, pattern, compactPattern);
  }
  return { sql: where.join(" AND "), parameters };
}

export function listShopOrders(
  database: AppDatabase,
  input: {
    readonly apiClientId?: string;
    readonly shopStatus?: ShopStatus;
    readonly receivedOnly?: boolean;
    readonly q?: string;
    readonly limit: number;
    readonly now: number;
    readonly publicOrigin: string;
  },
): readonly ShopOrderRow[] {
  return database.read((connection) => {
    const payment = listWhere("payment", input);
    const history = listWhere("history", input);
    const rows = connection
      .prepare(
        `SELECT * FROM (
           SELECT ${SHOP_ORDER_COLUMNS}
           FROM payment_orders o
           LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
           WHERE ${payment.sql}
           UNION ALL
           SELECT ${SHOP_ORDER_COLUMNS}
           FROM qnq_shop_orders s
           LEFT JOIN payment_orders o ON o.order_id = s.order_id
           WHERE o.order_id IS NULL AND ${history.sql}
         )
         ORDER BY created_at DESC, order_id DESC
         LIMIT 500`,
      )
      .all(...payment.parameters, ...history.parameters) as unknown as ListedRow[];
    const projected = rows.map((row) => projectRow(row, input.now, input.publicOrigin));
    let filtered = projected;
    if (input.shopStatus) {
      filtered = projected.filter((row) => row.shop_status === input.shopStatus);
    } else if (input.receivedOnly) {
      filtered = projected.filter((row) =>
        (RECEIVED_SHOP_STATUSES as readonly string[]).includes(row.shop_status),
      );
    }
    return filtered.slice(0, input.limit);
  });
}

function loadShopRow(connection: DatabaseSync, orderId: string): ListedRow | undefined {
  return connection
    .prepare(
      `SELECT ${SHOP_ORDER_COLUMNS}
         FROM payment_orders o
         LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
         WHERE o.order_id = ?
       UNION ALL
       SELECT ${SHOP_ORDER_COLUMNS}
         FROM qnq_shop_orders s
         LEFT JOIN payment_orders o ON o.order_id = s.order_id
         WHERE o.order_id IS NULL AND s.order_id = ?
       LIMIT 1`,
    )
    .get(orderId, orderId) as unknown as ListedRow | undefined;
}

export function readShopOrder(
  database: AppDatabase,
  orderId: string,
  now: number,
  publicOrigin: string,
): ShopOrderRow | null {
  return database.read((connection) => {
    const row = loadShopRow(connection, orderId);
    return row ? projectRow(row, now, publicOrigin) : null;
  });
}

export type ShopTransitionFailure = {
  readonly code: "order_not_found" | "operation_conflict" | "match_state_conflict" | "validation_failed";
  readonly message: string;
};

export type ShopTransitionResult =
  | { readonly ok: true; readonly row: ShopOrderRow; readonly closeCheckout: boolean }
  | { readonly ok: false; readonly failure: ShopTransitionFailure };

export function applyShopStatusPatch(
  database: AppDatabase,
  input: {
    readonly orderId: string;
    readonly patch: ShopStatusPatch;
    readonly actor: string;
    readonly now: number;
    readonly publicOrigin: string;
  },
): ShopTransitionResult {
  return database.write((connection) => {
    const current = loadShopRow(connection, input.orderId);
    if (!current) {
      return { ok: false, failure: { code: "order_not_found", message: "订单不存在" } };
    }
    const projected = projectRow(current, input.now, input.publicOrigin);
    const nextStatus = input.patch.shop_status ?? projected.shop_status;
    if (input.patch.shop_status && input.patch.shop_status !== projected.shop_status) {
      if (!allowedTransitions(projected.shop_status).includes(input.patch.shop_status)) {
        return {
          ok: false,
          failure: {
            code: "operation_conflict",
            message: `不能从「${SHOP_STATUS_LABELS[projected.shop_status]}」改为「${SHOP_STATUS_LABELS[input.patch.shop_status]}」`,
          },
        };
      }
      if (
        input.patch.shop_status === "paid" &&
        projected.origin !== "qnq_history" &&
        current.payment_status !== "CONFIRMED"
      ) {
        return {
          ok: false,
          failure: {
            code: "match_state_conflict",
            message: "支付宝尚未确认收款。请到「待处理 / 对账」核账，不要在这里手工记已收款。",
          },
        };
      }
    }
    const appleProcessing =
      input.patch.apple_processing === undefined
        ? projected.apple_processing
        : input.patch.apple_processing;
    const code =
      input.patch.display_code === undefined
        ? current.display_code
        : input.patch.display_code === ""
          ? null
          : normalizeDisplayCode(input.patch.display_code);
    const suffix =
      input.patch.display_code_suffix !== undefined
        ? (input.patch.display_code_suffix === "" ? null : input.patch.display_code_suffix)
        : input.patch.display_code !== undefined
          ? displayCodeSuffix(code)
          : projected.display_code_suffix;
    const note =
      input.patch.shop_note === undefined
        ? projected.shop_note
        : input.patch.shop_note === ""
          ? null
          : input.patch.shop_note;
    const udid =
      input.patch.display_udid === undefined
        ? current.display_udid
        : input.patch.display_udid === ""
          ? null
          : normalizeDisplayUdid(input.patch.display_udid);
    const displayCode = code ?? projected.display_code ?? null;
    const hmac = input.actor.startsWith("api:");
    let reviewStatus: ReviewStatus = input.patch.review_status ?? projected.review_status;
    // HMAC bind/resume must not downgrade a redeem that admin already 审核通过.
    // Review follows display_code (stock/redeem), not the payment order row.
    if (hmac && input.patch.review_status === "pending") {
      if (projected.review_status === "approved") {
        reviewStatus = "approved";
      } else if (displayCode) {
        const sibling = connection
          .prepare(
            `SELECT 1 AS ok
               FROM qnq_shop_orders
              WHERE display_code = ? AND review_status = 'approved'
              LIMIT 1`,
          )
          .get(displayCode) as { ok: number } | undefined;
        if (sibling) reviewStatus = "approved";
      }
    }
    const closedAt = nextStatus === "closed" ? (projected.closed_at ? Date.parse(projected.closed_at) : input.now) : null;
    connection
      .prepare(
        `INSERT INTO qnq_shop_orders(
           order_id, shop_status, apple_processing, display_code_suffix, display_code, display_udid, shop_note, closed_at, updated_at, updated_by, source, review_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'perpay', ?)
         ON CONFLICT(order_id) DO UPDATE SET
           shop_status = excluded.shop_status,
           apple_processing = excluded.apple_processing,
           display_code_suffix = excluded.display_code_suffix,
           display_code = excluded.display_code,
           display_udid = excluded.display_udid,
           shop_note = excluded.shop_note,
           closed_at = excluded.closed_at,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by,
           review_status = excluded.review_status`,
      )
      .run(
        input.orderId,
        nextStatus,
        appleProcessing ? 1 : 0,
        suffix,
        code,
        udid,
        note,
        closedAt,
        input.now,
        input.actor.slice(0, 64),
        reviewStatus,
      );
    if (input.patch.review_status !== undefined && displayCode && (!hmac || reviewStatus === "approved")) {
      connection
        .prepare(
          `UPDATE qnq_shop_orders
              SET review_status = ?, updated_at = ?, updated_by = ?
            WHERE display_code = ?`,
        )
        .run(reviewStatus, input.now, input.actor.slice(0, 64), displayCode);
    }
    const updated = loadShopRow(connection, input.orderId)!;
    return {
      ok: true,
      row: projectRow(updated, input.now, input.publicOrigin),
      closeCheckout: nextStatus === "closed" && current.checkout_status === "OPEN" && projected.origin !== "qnq_history",
    };
  });
}

export function applyQnqFulfillmentByMerchantNo(
  database: AppDatabase,
  input: {
    readonly apiClientId: string;
    readonly merchantOrderNo: string;
    readonly patch: ShopStatusPatch;
    readonly actor: string;
    readonly now: number;
    readonly publicOrigin: string;
  },
): ShopTransitionResult {
  const orderId = database.read((connection) => {
    const row = connection
      .prepare(
        `SELECT order_id AS order_id
           FROM payment_orders
          WHERE api_client_id = ? AND merchant_order_no = ?
          LIMIT 1`,
      )
      .get(input.apiClientId, input.merchantOrderNo) as { order_id: string } | undefined;
    return row?.order_id ?? null;
  });
  if (!orderId) {
    return { ok: false, failure: { code: "order_not_found", message: "订单不存在" } };
  }
  return applyShopStatusPatch(database, {
    orderId,
    patch: input.patch,
    actor: input.actor,
    now: input.now,
    publicOrigin: input.publicOrigin,
  });
}

export function readShopOrderByMerchantNo(
  database: AppDatabase,
  input: {
    readonly apiClientId: string;
    readonly merchantOrderNo: string;
    readonly now: number;
    readonly publicOrigin: string;
  },
): ShopOrderRow | null {
  const orderId = database.read((connection) => {
    const row = connection
      .prepare(
        `SELECT order_id AS order_id
           FROM payment_orders
          WHERE api_client_id = ? AND merchant_order_no = ?
          LIMIT 1`,
      )
      .get(input.apiClientId, input.merchantOrderNo) as { order_id: string } | undefined;
    return row?.order_id ?? null;
  });
  if (!orderId) return null;
  return readShopOrder(database, orderId, input.now, input.publicOrigin);
}

export function expireUnpaidShopOrders(
  database: AppDatabase,
  input: {
    readonly now: number;
    readonly actor: string;
    readonly publicOrigin: string;
    readonly apiClientId?: string;
  },
): { readonly closedOrderIds: readonly { readonly orderId: string; readonly apiClientId: string; readonly closeCheckout: boolean }[] } {
  return database.write((connection) => {
    const parameters: Array<string | number> = [input.now];
    let clientClause = "";
    if (input.apiClientId) {
      clientClause = " AND o.api_client_id = ?";
      parameters.push(input.apiClientId);
    }
    const rows = connection
      .prepare(
        `SELECT o.order_id AS order_id,
                o.api_client_id AS api_client_id,
                o.checkout_status AS checkout_status
           FROM payment_orders o
           LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
          WHERE o.payment_status = 'UNPAID'
            AND (o.checkout_status != 'OPEN' OR o.expires_at <= ?)
            AND (s.shop_status IS NULL OR s.shop_status NOT IN ('closed', 'risk'))
            ${clientClause}`,
      )
      .all(...parameters) as Array<{ order_id: string; api_client_id: string; checkout_status: string }>;
    const closedOrderIds: Array<{ orderId: string; apiClientId: string; closeCheckout: boolean }> = [];
    const insert = connection.prepare(
      `INSERT INTO qnq_shop_orders(
         order_id, shop_status, apple_processing, display_code_suffix, display_code, display_udid, shop_note, closed_at, updated_at, updated_by, source
       ) VALUES (?, 'closed', 0, NULL, NULL, NULL, NULL, ?, ?, ?, 'perpay')
       ON CONFLICT(order_id) DO UPDATE SET
         shop_status = 'closed',
         closed_at = COALESCE(qnq_shop_orders.closed_at, excluded.closed_at),
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
    );
    for (const row of rows) {
      insert.run(row.order_id, input.now, input.now, input.actor.slice(0, 64));
      closedOrderIds.push({
        orderId: row.order_id,
        apiClientId: row.api_client_id,
        closeCheckout: row.checkout_status === "OPEN",
      });
    }
    return { closedOrderIds };
  });
}
