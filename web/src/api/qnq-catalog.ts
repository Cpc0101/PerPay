import { ApiError, readCsrfToken } from "@/api/client";

export interface CatalogApp {
  id: string;
  name: string;
  subtitle: string;
  version: string;
  size: number;
  bundleId: string;
  minIOS: string;
  fileName: string;
  ipa: string;
  ipaSource: string;
  icon: string;
  releaseNote: string;
  source: string;
  sourceUrl: string;
  enabled: boolean;
  updatedAt: string;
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

function csrfHeaders(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  const csrf = readCsrfToken();
  if (csrf) headers.set("X-CSRF-Token", csrf);
  return headers;
}

export async function listCatalogApps(
  clientId: string | null,
  signal?: AbortSignal,
): Promise<CatalogApp[]> {
  const response = await fetch(`${shopPrefix(clientId)}/qnq/apps`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  const payload = await readJson(response) as { data: CatalogApp[] };
  return payload.data;
}

export async function createCatalogApp(
  clientId: string | null,
  input: { id: string; appName: string; subtitle?: string; file: File },
): Promise<CatalogApp> {
  const params = new URLSearchParams();
  params.set("id", input.id);
  params.set("appName", input.appName);
  params.set("name", input.file.name);
  if (input.subtitle) params.set("subtitle", input.subtitle);
  const response = await fetch(`${shopPrefix(clientId)}/qnq/apps?${params}`, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: csrfHeaders({ "Content-Type": "application/octet-stream" }),
    body: input.file,
  });
  const payload = await readJson(response) as { data: CatalogApp };
  return payload.data;
}

export async function updateCatalogAppIpa(
  clientId: string | null,
  id: string,
  file: File,
): Promise<CatalogApp> {
  const params = new URLSearchParams();
  params.set("name", file.name);
  const response = await fetch(
    `${shopPrefix(clientId)}/qnq/apps/${encodeURIComponent(id)}/ipa?${params}`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: csrfHeaders({ "Content-Type": "application/octet-stream" }),
      body: file,
    },
  );
  const payload = await readJson(response) as { data: CatalogApp };
  return payload.data;
}
