import { ApiError, readCsrfToken } from "@/api/client";

export type SkuKind = "generic" | "qnq";

export interface TenantSku {
  sku_id: string;
  client_id: string;
  site_name?: string | null;
  sku_code: string;
  name: string;
  amount_cents: number;
  kind: SkuKind;
  duration_days: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

function prefix(clientId: string | null): string {
  return clientId
    ? `/api/admin/v1/sites/${encodeURIComponent(clientId)}`
    : "/api/admin/v1";
}

async function readJson(response: Response): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response, payload);
  return payload;
}

export interface SkuSite {
  client_id: string;
  name: string;
}

export async function listTenantSkus(clientId: string | null, signal?: AbortSignal): Promise<{ skus: TenantSku[]; sites: SkuSite[] }> {
  const payload = await readJson(await fetch(`${prefix(clientId)}/skus`, { signal, headers: { accept: "application/json" } }));
  const record = payload && typeof payload === "object" ? payload as { data?: TenantSku[]; sites?: SkuSite[] } : {};
  return {
    skus: Array.isArray(record.data) ? record.data : [],
    sites: Array.isArray(record.sites) ? record.sites : [],
  };
}

export async function createTenantSku(
  clientId: string | null,
  body: { client_id?: string; sku_code: string; name: string; amount_cents: number; kind: SkuKind; duration_days: number | null; active: boolean },
): Promise<TenantSku> {
  const csrf = readCsrfToken();
  const payload = await readJson(await fetch(`${prefix(clientId)}/skus`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(body),
  }));
  return (payload as { data: TenantSku }).data;
}

export async function updateTenantSku(
  clientId: string | null,
  skuId: string,
  body: { name?: string; amount_cents?: number; kind?: SkuKind; active?: boolean },
): Promise<TenantSku> {
  const csrf = readCsrfToken();
  const payload = await readJson(await fetch(`${prefix(clientId)}/skus/${encodeURIComponent(skuId)}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(body),
  }));
  return (payload as { data: TenantSku }).data;
}

export async function listTenantHostnames(clientId: string): Promise<string[]> {
  const payload = await readJson(await fetch(
    `/api/admin/v1/sites/${encodeURIComponent(clientId)}/tenant-hostnames`,
    { headers: { accept: "application/json" } },
  ));
  const data = payload && typeof payload === "object" && "data" in payload
    ? (payload as { data: { hostnames?: string[] } }).data
    : null;
  return Array.isArray(data?.hostnames) ? data.hostnames : [];
}

export async function saveTenantHostnames(clientId: string, hostnames: string[]): Promise<string[]> {
  const csrf = readCsrfToken();
  const payload = await readJson(await fetch(
    `/api/admin/v1/sites/${encodeURIComponent(clientId)}/tenant-hostnames`,
    {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify({ hostnames }),
    },
  ));
  const data = payload && typeof payload === "object" && "data" in payload
    ? (payload as { data: { hostnames?: string[] } }).data
    : null;
  return Array.isArray(data?.hostnames) ? data.hostnames : [];
}
