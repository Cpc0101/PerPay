/** Shared by the settings API and admin UI; never verifies the recipient account. */
export const MAX_COLLECTION_CODE_PAYLOAD_BYTES = 2_331;
const COLLECTION_CODE_PATTERN = /^https?:\/\/qr\.alipay\.com\/([A-Za-z0-9_-]+)(?:\?[^#]*)?$/i;
/** Alipay userId (PID) used by the money-scan scheme that fills the amount field. */
export const ALIPAY_USER_ID_PATTERN = /^2088[0-9]{12}$/;
export const ALIPAY_COLLECTION_USER_ID_METADATA_KEY = "alipay_collection_user_id";

export function collectionCodeError(value: string): string | null {
  if (new TextEncoder().encode(value).length > MAX_COLLECTION_CODE_PAYLOAD_BYTES) {
    return "收款码链接过长，请核对是否为正常的支付宝收款码。";
  }
  // Alipay's original QR links may use uppercase characters or HTTP. Preserve
  // the payload exactly; do not turn arbitrary URLs or app-launch links into codes.
  if (/[\ud800-\udfff]/u.test(value) || /[\s\u0000-\u001f\u007f\\]/u.test(value) ||
      !COLLECTION_CODE_PATTERN.test(value)) {
    return "请使用支付宝收款码，内容应为 qr.alipay.com 开头的完整收款链接。";
  }
  return null;
}

/** The path identifies the collection code; its original link stays unchanged. */
export function collectionCodeId(value: string): string | null {
  return COLLECTION_CODE_PATTERN.exec(value)?.[1] ?? null;
}

/** Yuan string Alipay amount fields accept, or null when cents cannot be a payable amount. */
export function formatAlipayYuanAmount(amountCents: number): string | null {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return null;
  return (amountCents / 100).toFixed(2);
}

/** 16-digit Alipay userId starting with 2088, or null. */
export function parseAlipayUserId(value: unknown): string | null {
  return typeof value === "string" && ALIPAY_USER_ID_PATTERN.test(value) ? value : null;
}

/**
 * Locked-amount 收款码 jump: Alipay opens 转账/收款 with `a` already filled.
 * `u` must be the payee userId; 经营码 tokens are not userIds.
 */
export function alipayMoneyScanLaunchUrl(userId: string, amountCents: number): string | null {
  const parsed = parseAlipayUserId(userId);
  const yuan = formatAlipayYuanAmount(amountCents);
  if (parsed === null || yuan === null) return null;
  const biz = JSON.stringify({ s: "money", u: parsed, a: yuan });
  return `alipays://platformapi/startapp?appId=20000123&actionType=scan&biz_data=${encodeURIComponent(biz)}`;
}

export function alipayLaunchFillsAmount(url: string | null | undefined): boolean {
  return typeof url === "string" && url.includes("appId=20000123") && url.includes("actionType=scan");
}

/** Set or replace one query key without rewriting host, case, or other keys. */
function withAlipayQuery(payload: string, key: "amount" | "money", yuan: string): string {
  const pattern = new RegExp(`([?&])${key}=[^&#]*`, "i");
  if (pattern.test(payload)) {
    return payload.replace(pattern, `$1${key}=${yuan}`);
  }
  const hashIndex = payload.indexOf("#");
  const base = hashIndex === -1 ? payload : payload.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : payload.slice(hashIndex);
  return `${base}${base.includes("?") ? "&" : "?"}${key}=${yuan}${hash}`;
}

/** Attach both `amount` and `money`; 经营码 often still ignores both. */
function withAlipayAmountQueries(payload: string, yuan: string): string {
  return withAlipayQuery(withAlipayQuery(payload, "amount", yuan), "money", yuan);
}

/**
 * Build the Alipay launch URL for a validated qr.alipay.com payload.
 * When a payee userId and payable cents are present, use the money-scan scheme
 * so Alipay opens with the amount already filled. Otherwise attach `amount` and
 * `money` on the 经营码 scan-intent (personal fkx codes honor these).
 */
export function alipayQrLaunchUrl(
  value: string,
  amountCents?: number,
  userId?: string | null,
): string | null {
  if (collectionCodeError(value) !== null) return null;
  if (amountCents !== undefined && userId) {
    const filled = alipayMoneyScanLaunchUrl(userId, amountCents);
    if (filled) return filled;
  }
  const yuan = amountCents === undefined ? null : formatAlipayYuanAmount(amountCents);
  const qrcode = yuan ? withAlipayAmountQueries(value, yuan) : value;
  const encoded = collectionCodeError(qrcode) === null ? qrcode : value;
  const scheme = `alipays://platformapi/startapp?saId=10000007&qrcode=${encodeURIComponent(encoded)}`;
  return yuan
    ? `${scheme}&amount=${encodeURIComponent(yuan)}&money=${encodeURIComponent(yuan)}`
    : scheme;
}
