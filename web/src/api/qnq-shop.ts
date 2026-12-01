import { ApiError, readCsrfToken } from "@/api/client";

export const SHOP_STATUSES = [
  "queued",
  "paying",
  "paid",
  "minted",
  "redeemed",
  "closed",
  "risk",
] as const;

export const RECEIVED_SHOP_STATUS = "received";

export const REVIEW_STATUSES = ["pending", "approved"] as const;

export type ShopStatus = (typeof SHOP_STATUSES)[number];
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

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

export interface ShopOrder {
  order_id: string;
  api_client_id: string;
  merchant_order_no: string;
  product_name: string;
  requested_amount_cents: number;
  payable_amount_cents: number;
  received_amount_cents: number | null;
  payment_status: "UNPAID" | "CONFIRMED" | "DISPUTED";
  checkout_status: "OPEN" | "CLOSED" | "EXPIRED";
  shop_status: ShopStatus;
  shop_status_source: "derived" | "manual";
  origin: "perpay" | "qnq_history";
  apple_processing: boolean;
  review_status: ReviewStatus;
  display_code: string | null;
  display_code_suffix: string | null;
  display_udid: string | null;
  shop_note: string | null;
  checkout_url: string | null;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  allowed_transitions: ShopStatus[];
}

function shopPrefix(clientId: string | null): string {
  return clientId
    ? `/api/admin/v1/sites/${encodeURIComponent(clientId)}`
    : "/api/admin/v1";
}

async function readJson(response: Response): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response, payload);
  return payload;
}

export async function listShopOrders(
  clientId: string | null,
  query: { shopStatus?: ShopStatus | typeof RECEIVED_SHOP_STATUS; q?: string },
  signal?: AbortSignal,
): Promise<ShopOrder[]> {
  const params = new URLSearchParams();
  params.set("limit", "100");
  if (query.shopStatus) params.set("shop_status", query.shopStatus);
  if (query.q) params.set("q", query.q);
  const response = await fetch(`${shopPrefix(clientId)}/qnq/orders?${params}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  const payload = await readJson(response) as { data: ShopOrder[] };
  return payload.data;
}

export async function patchShopOrder(
  clientId: string | null,
  orderId: string,
  body: {
    shop_status?: ShopStatus;
    apple_processing?: boolean;
    review_status?: ReviewStatus;
    display_code?: string | null;
    display_code_suffix?: string | null;
    shop_note?: string | null;
  },
): Promise<ShopOrder> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const csrf = readCsrfToken();
  if (csrf) headers.set("X-CSRF-Token", csrf);
  const response = await fetch(
    `${shopPrefix(clientId)}/qnq/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers,
      body: JSON.stringify(body),
    },
  );
  const payload = await readJson(response) as { data: ShopOrder };
  return payload.data;
}
