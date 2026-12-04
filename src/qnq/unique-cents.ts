/** Live 经营码 unique-cents 远程收款单 (¥20.01–¥20.05). Presentation only. */

export const UNIQUE_CENTS_REMOTE_PAYLOADS = Object.freeze({
  2001: "https://qr.alipay.com/45t17136tla51tochihcw56",
  2002: "https://qr.alipay.com/45t16331wjoy1qylaghcm57",
  2003: "https://qr.alipay.com/45t15325oj3h7yxxxaensd2",
  2004: "https://qr.alipay.com/45t16353nkgx8kpjrb1sdea",
  2005: "https://qr.alipay.com/45t187645m2kafu8bdtayff",
} as const);

export type UniqueCentsPayable = keyof typeof UNIQUE_CENTS_REMOTE_PAYLOADS;

export function uniqueCentsPayload(payableAmountCents: number): string | null {
  if (!Number.isInteger(payableAmountCents)) return null;
  const payload = UNIQUE_CENTS_REMOTE_PAYLOADS[payableAmountCents as UniqueCentsPayable];
  return payload ?? null;
}

export function isRemoteCollectPayload(payload: string): boolean {
  return /qr\.alipay\.com\/45t/i.test(payload);
}

export function withUniqueCentsPayload(
  payableAmountCents: number,
  fallbackPayload: string,
): string {
  const mapped = uniqueCentsPayload(payableAmountCents);
  if (!mapped) return fallbackPayload;
  // Only rewrite 经营码 / already-substituted 45t tokens. Test and other
  // 收款码 payloads must keep their original QR.
  if (!/qr\.alipay\.com\/(?:2m|45t)/i.test(fallbackPayload)) return fallbackPayload;
  return mapped;
}
