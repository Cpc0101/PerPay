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

export interface CreateCatalogAppInput {
  id: string;
  appName: string;
  fileName: string;
  ipa: Uint8Array;
  subtitle?: string;
  minIOS?: string;
  icon?: string;
  releaseNote?: string;
  source?: string;
}

export interface UpdateCatalogIpaInput {
  fileName: string;
  ipa: Uint8Array;
}

export interface QnqCatalogGateway {
  listApps(): Promise<CatalogApp[]>;
  createApp(input: CreateCatalogAppInput): Promise<CatalogApp>;
  updateIpa(id: string, input: UpdateCatalogIpaInput): Promise<CatalogApp>;
}

export class QnqCatalogError extends Error {
  readonly status: 400 | 404 | 409 | 422 | 503;
  readonly code: "validation_failed" | "asset_not_found" | "operation_conflict" | "settings_unavailable";

  constructor(
    status: 400 | 404 | 409 | 422 | 503,
    code: "validation_failed" | "asset_not_found" | "operation_conflict" | "settings_unavailable",
    message: string,
  ) {
    super(message);
    this.name = "QnqCatalogError";
    this.status = status;
    this.code = code;
  }
}

function readBase(env: NodeJS.ProcessEnv): { base: string; token: string } | null {
  const base = String(env.QNQ_CATALOG_BASE_URL || env.QNQ_BASE_URL || "https://qnq.minocc.top").trim().replace(/\/$/, "");
  const token = String(env.QNQ_ADMIN_TOKEN || "").trim();
  if (!base || !token) return null;
  return { base, token };
}

function asApp(value: unknown): CatalogApp {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    id: String(row.id || ""),
    name: String(row.name || ""),
    subtitle: String(row.subtitle || ""),
    version: String(row.version || ""),
    size: Number(row.size) || 0,
    bundleId: String(row.bundleId || ""),
    minIOS: String(row.minIOS || ""),
    fileName: String(row.fileName || ""),
    ipa: String(row.ipa || ""),
    ipaSource: String(row.ipaSource || ""),
    icon: String(row.icon || ""),
    releaseNote: String(row.releaseNote || ""),
    source: String(row.source || ""),
    sourceUrl: String(row.sourceUrl || ""),
    enabled: row.enabled !== false,
    updatedAt: String(row.updatedAt || ""),
  };
}

function mapQnqFailure(status: number, message: string): QnqCatalogError {
  if (status === 401 || status === 403 || status === 503) {
    return new QnqCatalogError(503, "settings_unavailable", message || "全能签精选应用接口不可用");
  }
  if (status === 404) return new QnqCatalogError(404, "asset_not_found", message || "精选应用不存在");
  if (status === 409) return new QnqCatalogError(409, "operation_conflict", message || "应用 id 已存在");
  if (status === 400) return new QnqCatalogError(422, "validation_failed", message || "精选应用请求无效");
  return new QnqCatalogError(503, "settings_unavailable", message || "全能签精选应用接口不可用");
}

async function readQnqJson(response: Response): Promise<Record<string, unknown>> {
  const payload = await response.json().catch(() => undefined);
  const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  if (!response.ok) {
    throw mapQnqFailure(response.status, String(body.error || ""));
  }
  return body;
}

export function createQnqCatalogGateway(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): QnqCatalogGateway | null {
  const config = readBase(env);
  if (!config) return null;
  const headers = () => ({
    "x-admin-token": config.token,
  });
  return {
    async listApps() {
      const response = await fetchImpl(`${config.base}/api/admin/catalog`, {
        method: "GET",
        headers: headers(),
      });
      const body = await readQnqJson(response);
      return Array.isArray(body.apps) ? body.apps.map(asApp) : [];
    },
    async createApp(input) {
      const params = new URLSearchParams();
      params.set("id", input.id);
      params.set("name", input.fileName);
      params.set("appName", input.appName);
      if (input.subtitle) params.set("subtitle", input.subtitle);
      if (input.minIOS) params.set("minIOS", input.minIOS);
      if (input.icon) params.set("icon", input.icon);
      if (input.releaseNote) params.set("releaseNote", input.releaseNote);
      if (input.source) params.set("source", input.source);
      const response = await fetchImpl(`${config.base}/api/admin/catalog?${params}`, {
        method: "POST",
        headers: { ...headers(), "content-type": "application/octet-stream" },
        body: input.ipa,
      });
      const body = await readQnqJson(response);
      return asApp(body.app);
    },
    async updateIpa(id, input) {
      const params = new URLSearchParams();
      params.set("name", input.fileName);
      const response = await fetchImpl(
        `${config.base}/api/admin/catalog/${encodeURIComponent(id)}/ipa?${params}`,
        {
          method: "POST",
          headers: { ...headers(), "content-type": "application/octet-stream" },
          body: input.ipa,
        },
      );
      const body = await readQnqJson(response);
      return asApp(body.app);
    },
  };
}
