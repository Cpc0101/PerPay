function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface ShopPageSku {
  readonly sku_id: string;
  readonly name: string;
  readonly amount_cents: number;
  readonly kind: string;
}

export function yuan(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

function layout(title: string, body: string, cspNonce?: string): string {
  const nonce = cspNonce ? ` nonce="${escapeHtml(cspNonce)}"` : "";
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style${nonce}>
body{margin:0;min-height:100vh;background:#f4f7ff;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;color:#17233c}
main{max-width:480px;margin:0 auto;padding:28px 18px 48px}
h1{font-size:22px;margin:0 0 8px}
p,li{color:#5b6572;line-height:1.65;font-size:14px}
.card{background:#fff;border-radius:18px;padding:18px 16px;margin:12px 0;box-shadow:0 12px 32px rgba(31,58,95,.08)}
.row{display:flex;justify-content:space-between;gap:12px;align-items:center}
button,input{font:inherit}input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #d7e2f5;border-radius:12px}
button,.btn{display:block;width:100%;margin-top:12px;padding:12px;border:0;border-radius:12px;background:#1c64f2;color:#fff;font-weight:650;text-align:center;text-decoration:none;cursor:pointer}
.alt{background:#fff;color:#1c64f2;border:1px solid #c9dcff}
.muted{font-size:12px;color:#7b8694}
</style></head><body><main>${body}</main></body></html>`;
}

export function renderShopCatalog(input: {
  tenantName: string;
  hostname: string;
  phone: string | null;
  skus: readonly ShopPageSku[];
  message?: string | null;
  cspNonce?: string;
}): string {
  const items = input.skus.length
    ? input.skus
        .map(
          (sku) => `<div class="card">
<div class="row"><strong>${escapeHtml(sku.name)}</strong><span>${escapeHtml(yuan(sku.amount_cents))}</span></div>
<p class="muted">${sku.kind === "qnq" ? "全能签套餐 · 付款后走应用订单 / 兑换" : "本站商品"}</p>
<form method="post" action="/shop/checkout"><input type="hidden" name="sku_id" value="${escapeHtml(sku.sku_id)}">
<button type="submit">购买</button></form>
</div>`,
        )
        .join("")
    : `<div class="card"><p>这个站点还没有可售 SKU。</p></div>`;
  const account = input.phone
    ? `<p class="muted">已登录 ${escapeHtml(input.phone)} · <a href="/shop/logout">退出</a></p>`
    : `<p class="muted"><a href="/shop/login">手机号登录后购买</a></p>`;
  const message = input.message ? `<p>${escapeHtml(input.message)}</p>` : "";
  return layout(
    input.tenantName,
    `<h1>${escapeHtml(input.tenantName)}</h1>
<p class="muted">${escapeHtml(input.hostname)}</p>
${account}${message}${items}`,
    input.cspNonce,
  );
}

export function renderShopLogin(input: {
  phone?: string;
  sent?: boolean;
  debugCode?: string | null;
  error?: string | null;
  skuId?: string | null;
  cspNonce?: string;
}): string {
  const debug = input.debugCode
    ? `<p>测试验证码（未配置短信通道）：<strong>${escapeHtml(input.debugCode)}</strong></p>`
    : "";
  const error = input.error ? `<p>${escapeHtml(input.error)}</p>` : "";
  const sent = input.sent ? `<p>验证码已发送，5 分钟内有效。未配置短信服务时会走本地 stub。</p>` : "";
  const sku = input.skuId
    ? `<input type="hidden" name="sku_id" value="${escapeHtml(input.skuId)}">`
    : "";
  return layout(
    "手机号登录",
    `<h1>手机号登录 / 注册</h1>
${error}${sent}${debug}
<div class="card">
<form method="post" action="/shop/otp">${sku}
<label class="muted" for="phone">手机号</label>
<input id="phone" name="phone" inputmode="tel" autocomplete="tel" value="${escapeHtml(input.phone ?? "")}" required>
<button type="submit">发送验证码</button>
</form>
</div>
<div class="card">
<form method="post" action="/shop/verify">${sku}
<label class="muted" for="phone2">手机号</label>
<input id="phone2" name="phone" inputmode="tel" value="${escapeHtml(input.phone ?? "")}" required>
<label class="muted" for="code">验证码</label>
<input id="code" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" required>
<button type="submit">登录</button>
</form>
</div>
<a class="btn alt" href="/shop">返回商品</a>`,
    input.cspNonce,
  );
}

export function renderShopError(title: string, message: string, cspNonce?: string): string {
  return layout(
    title,
    `<div class="card"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<a class="btn" href="/shop">返回</a></div>`,
    cspNonce,
  );
}
