import { z } from "zod";
import { isValidWebhookDnsHostname } from "../infrastructure/network/public-address.ts";
import { siteClientIdSchema } from "../sites/model.ts";

export const SKU_KINDS = ["generic", "qnq"] as const;
export type SkuKind = (typeof SKU_KINDS)[number];

export const skuCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "SKU 编码须为 1–64 位字母、数字、点、下划线或连字符");

export const skuNameSchema = z.string().trim().min(1).max(200);
export const skuAmountSchema = z.number().int().min(1).max(9_999_999_998);
export const skuKindSchema = z.enum(SKU_KINDS);
export const skuDurationSchema = z.number().int().min(1).max(3650).nullable();

export const createSkuInputSchema = z
  .object({
    client_id: siteClientIdSchema.optional(),
    sku_code: skuCodeSchema,
    name: skuNameSchema,
    amount_cents: skuAmountSchema,
    kind: skuKindSchema.default("generic"),
    duration_days: skuDurationSchema.optional(),
    active: z.boolean().default(true),
  })
  .strict();

export const updateSkuInputSchema = z
  .object({
    name: skuNameSchema.optional(),
    amount_cents: skuAmountSchema.optional(),
    kind: skuKindSchema.optional(),
    duration_days: skuDurationSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.amount_cents !== undefined ||
      value.kind !== undefined ||
      value.duration_days !== undefined ||
      value.active !== undefined,
    { message: "至少需要一个可更新字段" },
  );

const hostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .refine((value) => isValidWebhookDnsHostname(value), {
    message: "请填写有效的公网域名，不包含路径、端口、IP 或通配符。",
  });

export const replaceHostnamesInputSchema = z
  .object({
    hostnames: z.array(hostnameSchema).max(16),
  })
  .strict();

export const phoneSchema = z.string().trim().transform((value, context) => {
  const phone = normalizePhone(value);
  if (!phone) {
    context.addIssue({ code: "custom", message: "请填写有效的手机号" });
    return z.NEVER;
  }
  return phone;
});

export const otpSchema = z.string().trim().regex(/^\d{6}$/, "验证码为 6 位数字");

export const sendOtpInputSchema = z.object({ phone: phoneSchema }).strict();
export const verifyOtpInputSchema = z
  .object({ phone: phoneSchema, code: otpSchema })
  .strict();
export const shopCheckoutInputSchema = z.object({ sku_id: z.uuid() }).strict();

export function normalizePhone(value: string): string | null {
  const compact = value.replace(/[\s-]/g, "");
  if (/^1[3-9]\d{9}$/.test(compact)) return compact;
  if (/^\+861[3-9]\d{9}$/.test(compact)) return compact.slice(3);
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return null;
}

export function normalizeHostname(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!isValidWebhookDnsHostname(host)) return null;
  return host;
}

export interface TenantSku {
  readonly sku_id: string;
  readonly client_id: string;
  readonly sku_code: string;
  readonly name: string;
  readonly amount_cents: number;
  readonly kind: SkuKind;
  readonly duration_days: number | null;
  readonly site_name: string | null;
  readonly active: boolean;
  readonly created_at: number;
  readonly updated_at: number;
}

export interface TenantUser {
  readonly user_id: string;
  readonly client_id: string;
  readonly phone: string;
  readonly created_at: number;
}

export interface TenantSession {
  readonly session_id: string;
  readonly user_id: string;
  readonly client_id: string;
  readonly phone: string;
  readonly token: string;
  readonly expires_at: number;
}

export type { z };
