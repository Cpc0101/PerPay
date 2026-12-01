import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { AppDatabase } from "../database/database.ts";
import {
  displayCodeSuffix,
  normalizeDisplayCode,
  normalizeDisplayUdid,
  normalizeQnqProductName,
  type ShopStatus,
} from "./shop-orders.ts";

export { displayCodeSuffix, normalizeDisplayCode, normalizeQnqProductName };

export interface QnqHistoryOrder {
  readonly no: string;
  readonly status: string;
  readonly packageName?: string | null;
  readonly price?: number | null;
  readonly createdAt?: string | null;
  readonly closedAt?: string | null;
  readonly code?: string | null;
  readonly udid?: string | null;
  readonly channel?: string | null;
}

export interface ImportHistoryResult {
  readonly imported: number;
  readonly updated: number;
  readonly skipped: number;
  readonly orderIds: readonly string[];
}

const ORDER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Deterministic UUID v4 so re-import is idempotent and matches PerPay order_id shape. */
export function historyOrderId(merchantOrderNo: string): string {
  const hash = createHash("sha256").update(`qnq-history:${merchantOrderNo}`).digest("hex");
  const variant = ((Number.parseInt(hash[16] ?? "0", 16) & 0x3) + 8).toString(16);
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  if (!ORDER_ID_PATTERN.test(id)) {
    throw new Error(`generated history order id is not a UUID v4: ${id}`);
  }
  return id;
}

export function mapQnqShopStatus(input: {
  readonly status: string;
  readonly code?: string | null;
  readonly udid?: string | null;
}): ShopStatus {
  const status = input.status.trim().toLowerCase();
  if (status === "closed") return "closed";
  if (status === "ready") return "redeemed";
  if (status === "paid") {
    if (input.code && input.udid) return "redeemed";
    if (input.code) return "minted";
    return "paid";
  }
  if (status === "pending") return "queued";
  return "paid";
}

function parseTime(value: string | null | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function amountCents(price: number | null | undefined): number {
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) return 0;
  return Math.round(price * 100);
}

function shopNote(order: QnqHistoryOrder): string {
  const parts = ["QNQ 历史导入", order.status, order.channel].filter(
    (part): part is string => Boolean(part && String(part).trim()),
  );
  return parts.join(" · ").slice(0, 200);
}

function insertHistoryRow(
  connection: DatabaseSync,
  input: {
    readonly apiClientId: string;
    readonly actor: string;
    readonly now: number;
    readonly order: QnqHistoryOrder;
  },
): "imported" | "updated" | "skipped" {
  const no = input.order.no.trim();
  if (!no) return "skipped";
  const existingPayment = connection
    .prepare("SELECT 1 AS ok FROM payment_orders WHERE merchant_order_no = ? LIMIT 1")
    .get(no) as { ok: number } | undefined;
  if (existingPayment) return "skipped";
  const orderId = historyOrderId(no);
  const existingOverlay = connection
    .prepare(
      "SELECT order_id AS order_id, source AS source, display_code AS display_code, display_udid AS display_udid FROM qnq_shop_orders WHERE order_id = ? OR history_merchant_order_no = ? LIMIT 1",
    )
    .get(orderId, no) as {
      order_id: string;
      source: string;
      display_code: string | null;
      display_udid: string | null;
    } | undefined;
  const closed = input.order.status.trim().toLowerCase() === "closed";
  if (closed) {
    if (existingOverlay?.source === "qnq_history") {
      connection
        .prepare("DELETE FROM qnq_shop_orders WHERE order_id = ? AND source = 'qnq_history'")
        .run(existingOverlay.order_id);
    }
    return "skipped";
  }
  if (existingOverlay?.source === "perpay") return "skipped";
  const shopStatus = mapQnqShopStatus(input.order);
  const createdAt = parseTime(input.order.createdAt, input.now);
  const productName = normalizeQnqProductName(input.order.packageName);
  const code = normalizeDisplayCode(input.order.code) ?? existingOverlay?.display_code ?? null;
  const suffix = displayCodeSuffix(code);
  const udid = normalizeDisplayUdid(input.order.udid) ?? existingOverlay?.display_udid ?? null;
  if (existingOverlay) {
    connection
      .prepare(
        `UPDATE qnq_shop_orders
            SET display_code = ?, display_code_suffix = ?, display_udid = ?, history_product_name = ?,
                updated_at = ?, updated_by = ?
          WHERE order_id = ?`,
      )
      .run(code, suffix, udid, productName, input.now, input.actor.slice(0, 64), existingOverlay.order_id);
    return "updated";
  }
  connection
    .prepare(
      `INSERT INTO qnq_shop_orders(
         order_id, shop_status, apple_processing, display_code, display_code_suffix, display_udid, shop_note, closed_at,
         updated_at, updated_by, source, history_api_client_id, history_merchant_order_no,
         history_product_name, history_requested_amount_cents, history_created_at
       ) VALUES (?, ?, 0, ?, ?, ?, ?, NULL, ?, ?, 'qnq_history', ?, ?, ?, ?, ?)`,
    )
    .run(
      orderId,
      shopStatus,
      code,
      suffix,
      udid,
      shopNote(input.order),
      input.now,
      input.actor.slice(0, 64),
      input.apiClientId,
      no.slice(0, 128),
      productName,
      amountCents(input.order.price),
      createdAt,
    );
  return "imported";
}

export function purgeClosedQnqHistoryOrdersOnConnection(connection: DatabaseSync): number {
  const result = connection
    .prepare("DELETE FROM qnq_shop_orders WHERE source = 'qnq_history' AND shop_status = 'closed'")
    .run();
  return Number(result.changes ?? 0);
}

export function importQnqHistoryOrders(
  database: AppDatabase,
  input: {
    readonly apiClientId: string;
    readonly orders: readonly QnqHistoryOrder[];
    readonly actor?: string;
    readonly now?: number;
  },
): ImportHistoryResult {
  const now = input.now ?? Date.now();
  const actor = (input.actor ?? "qnq-import").slice(0, 64);
  return database.write((connection) => {
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const orderIds: string[] = [];
    for (const order of input.orders) {
      const result = insertHistoryRow(connection, {
        apiClientId: input.apiClientId,
        actor,
        now,
        order,
      });
      if (result === "imported") {
        imported += 1;
        orderIds.push(historyOrderId(order.no.trim()));
      } else if (result === "updated") {
        updated += 1;
        orderIds.push(historyOrderId(order.no.trim()));
      } else {
        skipped += 1;
      }
    }
    return { imported, updated, skipped, orderIds };
  });
}

export function importQnqHistoryOrdersOnConnection(
  connection: DatabaseSync,
  input: {
    readonly apiClientId: string;
    readonly orders: readonly QnqHistoryOrder[];
    readonly actor?: string;
    readonly now?: number;
  },
): ImportHistoryResult {
  const now = input.now ?? Date.now();
  const actor = (input.actor ?? "qnq-import").slice(0, 64);
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const orderIds: string[] = [];
  connection.exec("BEGIN IMMEDIATE");
  try {
    for (const order of input.orders) {
      const result = insertHistoryRow(connection, {
        apiClientId: input.apiClientId,
        actor,
        now,
        order,
      });
      if (result === "imported") {
        imported += 1;
        orderIds.push(historyOrderId(order.no.trim()));
      } else if (result === "updated") {
        updated += 1;
        orderIds.push(historyOrderId(order.no.trim()));
      } else {
        skipped += 1;
      }
    }
    connection.exec("COMMIT");
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
  return { imported, updated, skipped, orderIds };
}
