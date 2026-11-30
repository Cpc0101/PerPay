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

export type ShopStatus = (typeof SHOP_STATUSES)[number];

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

const ALLOWED_TRANSITIONS: Record<ShopStatus, readonly ShopStatus[]> = {
  queued: ["paying", "paid", "closed", "risk"],
  paying: ["paid", "closed", "risk"],
  paid: ["minted", "closed", "risk"],
  minted: ["redeemed", "closed", "risk"],
  redeemed: ["closed"],
  risk: ["paying", "paid", "closed"],
  closed: [],
};

export const shopStatusPatchSchema = z
  .object({
    shop_status: z.enum(SHOP_STATUSES).optional(),
    apple_processing: z.boolean().optional(),
    display_code_suffix: z
      .string()
      .trim()
      .max(8)
      .regex(/^[A-Z0-9]*$/)
      .nullable()
      .optional(),
    shop_note: z.string().trim().max(200).nullable().optional(),
  })
  .refine(
    (value) =>
      value.shop_status !== undefined ||
      value.apple_processing !== undefined ||
      value.display_code_suffix !== undefined ||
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
  readonly apple_processing: boolean;
  readonly display_code_suffix: string | null;
  readonly shop_note: string | null;
  readonly checkout_url: string;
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
  return "queued";
}

export function allowedTransitions(status: ShopStatus): readonly ShopStatus[] {
  return ALLOWED_TRANSITIONS[status];
}

function iso(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Date(value).toISOString();
}

function publicCheckoutUrl(publicOrigin: string, orderId: string): string {
  return `${publicOrigin.replace(/\/+$/, "")}/api/admin/v1/orders/${encodeURIComponent(orderId)}/checkout`;
}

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
  display_code_suffix: string | null;
  shop_note: string | null;
  overlay_closed_at: number | bigint | null;
}

function projectRow(row: ListedRow, now: number, publicOrigin: string): ShopOrderRow {
  const overlay = row.overlay_shop_status && SHOP_STATUS_SET.has(row.overlay_shop_status)
    ? (row.overlay_shop_status as ShopStatus)
    : null;
  const derived = deriveShopStatus({
    paymentStatus: row.payment_status,
    checkoutStatus: row.checkout_status,
    expiresAt: Number(row.expires_at),
    now,
  });
  const shopStatus = overlay ?? derived;
  return {
    order_id: row.order_id,
    api_client_id: row.api_client_id,
    merchant_order_no: row.merchant_order_no,
    product_name: row.product_name,
    requested_amount_cents: Number(row.requested_amount_cents),
    payable_amount_cents: Number(row.payable_amount_cents),
    received_amount_cents:
      row.received_amount_cents === null ? null : Number(row.received_amount_cents),
    payment_status: row.payment_status,
    checkout_status: row.checkout_status,
    shop_status: shopStatus,
    shop_status_source: overlay ? "manual" : "derived",
    apple_processing: Number(row.apple_processing ?? 0) === 1,
    display_code_suffix: row.display_code_suffix,
    shop_note: row.shop_note,
    checkout_url: publicCheckoutUrl(publicOrigin, row.order_id),
    created_at: iso(Number(row.created_at))!,
    expires_at: iso(Number(row.expires_at))!,
    closed_at: iso(row.overlay_closed_at === null || row.overlay_closed_at === undefined
      ? null
      : Number(row.overlay_closed_at)),
    allowed_transitions: allowedTransitions(shopStatus),
  };
}

export function listShopOrders(
  database: AppDatabase,
  input: {
    readonly apiClientId?: string;
    readonly shopStatus?: ShopStatus;
    readonly q?: string;
    readonly limit: number;
    readonly now: number;
    readonly publicOrigin: string;
  },
): readonly ShopOrderRow[] {
  return database.read((connection) => {
    const where = ["1 = 1"];
    const parameters: Array<string | number> = [];
    if (input.apiClientId) {
      where.push("o.api_client_id = ?");
      parameters.push(input.apiClientId);
    }
    if (input.q) {
      where.push("(o.merchant_order_no LIKE ? OR o.product_name LIKE ? OR o.order_id LIKE ?)");
      const pattern = `%${input.q.replaceAll("%", "").replaceAll("_", "")}%`;
      parameters.push(pattern, pattern, pattern);
    }
    const rows = connection
      .prepare(
        `SELECT
           o.order_id,
           o.api_client_id,
           o.merchant_order_no,
           o.product_name,
           o.requested_amount_cents,
           o.payable_amount_cents,
           o.received_amount_cents,
           o.payment_status,
           o.checkout_status,
           o.expires_at,
           o.created_at,
           s.shop_status AS overlay_shop_status,
           s.apple_processing,
           s.display_code_suffix,
           s.shop_note,
           s.closed_at AS overlay_closed_at
         FROM payment_orders o
         LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
         WHERE ${where.join(" AND ")}
         ORDER BY o.created_at DESC, o.order_id DESC
         LIMIT 500`,
      )
      .all(...parameters) as unknown as ListedRow[];
    const projected = rows.map((row) => projectRow(row, input.now, input.publicOrigin));
    const filtered = input.shopStatus
      ? projected.filter((row) => row.shop_status === input.shopStatus)
      : projected;
    return filtered.slice(0, input.limit);
  });
}

export function readShopOrder(
  database: AppDatabase,
  orderId: string,
  now: number,
  publicOrigin: string,
): ShopOrderRow | null {
  return database.read((connection) => {
    const row = connection
      .prepare(
        `SELECT
           o.order_id,
           o.api_client_id,
           o.merchant_order_no,
           o.product_name,
           o.requested_amount_cents,
           o.payable_amount_cents,
           o.received_amount_cents,
           o.payment_status,
           o.checkout_status,
           o.expires_at,
           o.created_at,
           s.shop_status AS overlay_shop_status,
           s.apple_processing,
           s.display_code_suffix,
           s.shop_note,
           s.closed_at AS overlay_closed_at
         FROM payment_orders o
         LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
         WHERE o.order_id = ?`,
      )
      .get(orderId) as unknown as ListedRow | undefined;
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
    const current = connection
      .prepare(
        `SELECT
           o.order_id,
           o.api_client_id,
           o.merchant_order_no,
           o.product_name,
           o.requested_amount_cents,
           o.payable_amount_cents,
           o.received_amount_cents,
           o.payment_status,
           o.checkout_status,
           o.expires_at,
           o.created_at,
           s.shop_status AS overlay_shop_status,
           s.apple_processing,
           s.display_code_suffix,
           s.shop_note,
           s.closed_at AS overlay_closed_at
         FROM payment_orders o
         LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
         WHERE o.order_id = ?`,
      )
      .get(input.orderId) as unknown as ListedRow | undefined;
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
      if (input.patch.shop_status === "paid" && current.payment_status !== "CONFIRMED") {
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
    const suffix =
      input.patch.display_code_suffix === undefined
        ? projected.display_code_suffix
        : input.patch.display_code_suffix === ""
          ? null
          : input.patch.display_code_suffix;
    const note =
      input.patch.shop_note === undefined
        ? projected.shop_note
        : input.patch.shop_note === ""
          ? null
          : input.patch.shop_note;
    const closedAt = nextStatus === "closed" ? (projected.closed_at ? Date.parse(projected.closed_at) : input.now) : null;
    connection
      .prepare(
        `INSERT INTO qnq_shop_orders(
           order_id, shop_status, apple_processing, display_code_suffix, shop_note, closed_at, updated_at, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(order_id) DO UPDATE SET
           shop_status = excluded.shop_status,
           apple_processing = excluded.apple_processing,
           display_code_suffix = excluded.display_code_suffix,
           shop_note = excluded.shop_note,
           closed_at = excluded.closed_at,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`,
      )
      .run(
        input.orderId,
        nextStatus,
        appleProcessing ? 1 : 0,
        suffix,
        note,
        closedAt,
        input.now,
        input.actor.slice(0, 64),
      );
    const updated = connection
      .prepare(
        `SELECT
           o.order_id,
           o.api_client_id,
           o.merchant_order_no,
           o.product_name,
           o.requested_amount_cents,
           o.payable_amount_cents,
           o.received_amount_cents,
           o.payment_status,
           o.checkout_status,
           o.expires_at,
           o.created_at,
           s.shop_status AS overlay_shop_status,
           s.apple_processing,
           s.display_code_suffix,
           s.shop_note,
           s.closed_at AS overlay_closed_at
         FROM payment_orders o
         LEFT JOIN qnq_shop_orders s ON s.order_id = o.order_id
         WHERE o.order_id = ?`,
      )
      .get(input.orderId) as unknown as ListedRow;
    return {
      ok: true,
      row: projectRow(updated, input.now, input.publicOrigin),
      closeCheckout: nextStatus === "closed" && current.checkout_status === "OPEN",
    };
  });
}
