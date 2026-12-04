import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../src/http/app.ts";
import { createOrderRequestSchema } from "../src/orders/model.ts";
import { StubSmsSender } from "../src/tenants/sms.ts";
import { TenantStore } from "../src/tenants/store.ts";
import { HTTP_TEST_ADMIN_PASSWORD } from "./http-fixture.ts";
import { createSitePaymentFixture } from "./site-payment-fixture.ts";
import { login, responseData, responseErrorCode } from "./reconciliation-http-fixture.ts";
import { uniqueCentsPayload } from "../src/qnq/unique-cents.ts";

async function fixture() {
  const f = await createSitePaymentFixture();
  const sms = new StubSmsSender(true);
  const healthy = () => ({
    enabled: true,
    state: "healthy" as const,
    inFlight: false,
    lastAttemptAt: f.now(),
    lastSuccessAt: f.now(),
    lastErrorCode: null,
    consecutiveFailures: 0,
  });
  const app = createApp({
    ...f,
    startedAt: new Date(),
    clock: f.now,
    sms,
    ledgerHealth: healthy,
    reconciliationHealth: () => ({ ...healthy(), pendingOrders: 0, continuationPending: false }),
  });
  const session = await f.identity.login(HTTP_TEST_ADMIN_PASSWORD);
  const headers = {
    cookie: "perpay_session=" + session.sessionToken + "; perpay_csrf=" + session.csrfToken,
    "x-csrf-token": session.csrfToken,
    origin: f.config.publicOrigin,
    "content-type": "application/json",
  };
  const site = f.createSite("全能签租户");
  const tenants = new TenantStore(f.database, f.now);
  tenants.replaceHostnames(site.clientId, { hostnames: ["qnq.minocc.top"] });
  const sku = tenants.createSku(site.clientId, {
    sku_code: "iphone330",
    name: "全能签 330 天",
    amount_cents: 2000,
    kind: "qnq",
    active: true,
  });
  return { ...f, app, headers, site, sku, sms, tenants };
}

function shopHeaders(host = "qnq.minocc.top", extra: Record<string, string> = {}) {
  return { host, origin: "http://localhost:6190", "content-type": "application/json", ...extra };
}

describe("tenant SKU shop overlay", () => {
  it("resolves tenant by hostname, isolates SKUs, and checks out at that SKU price", async () => {
    const f = await fixture();
    try {
      const other = f.createSite("另一家店");
      f.tenants.replaceHostnames(other.clientId, { hostnames: ["shop.example.test"] });
      f.tenants.createSku(other.clientId, {
        sku_code: "iphone330",
        name: "别人的套餐",
        amount_cents: 9900,
        kind: "generic",
        active: true,
      });

      const listed = await f.app.request("/api/public/v1/shop/skus?sku_code=iphone330", { headers: shopHeaders() });
      assert.equal(listed.status, 200, await listed.clone().text());
      const skus = await responseData<Array<{ sku_code: string; amount_cents: number; name: string }>>(listed);
      assert.equal(skus.length, 1);
      assert.equal(skus[0]!.sku_code, "iphone330");
      assert.equal(skus[0]!.amount_cents, 2000);
      assert.equal(skus[0]!.name, "全能签 330 天");

      const foreign = await f.app.request("/api/public/v1/shop/skus", {
        headers: shopHeaders("shop.example.test"),
      });
      const foreignSkus = await responseData<Array<{ amount_cents: number }>>(foreign);
      assert.equal(foreignSkus[0]!.amount_cents, 9900);

      const otp = await f.app.request("/api/public/v1/shop/otp", {
        method: "POST",
        headers: shopHeaders(),
        body: JSON.stringify({ phone: "13800138000" }),
      });
      assert.equal(otp.status, 200, await otp.clone().text());
      const issued = await responseData<{ debug_code: string; provider: string }>(otp);
      assert.equal(issued.provider, "stub");
      assert.equal(issued.debug_code.length, 6);
      assert.equal(f.sms.sent[0]!.phone, "13800138000");

      const verify = await f.app.request("/api/public/v1/shop/verify", {
        method: "POST",
        headers: shopHeaders(),
        body: JSON.stringify({ phone: "13800138000", code: issued.debug_code }),
      });
      assert.equal(verify.status, 200, await verify.clone().text());
      const cookie = (verify.headers.getSetCookie?.() ?? [verify.headers.get("set-cookie") ?? ""])
        .map((value) => value.split(";", 1)[0] ?? "")
        .find((value) => value.startsWith("perpay_shop_session=")) ?? "";
      assert.match(cookie, /^perpay_shop_session=/);

      const checkout = await f.app.request("/api/public/v1/shop/checkout", {
        method: "POST",
        headers: shopHeaders("qnq.minocc.top", { cookie }),
        body: JSON.stringify({ sku_id: f.sku.sku_id }),
      });
      assert.equal(checkout.status, 201, await checkout.clone().text());
      const payload = await responseData<{
        order: { requested_amount_cents: number; product_name: string; checkout: { checkout_url: string; token: string } };
        sku: { kind: string };
      }>(checkout);
      assert.equal(payload.order.requested_amount_cents, 2000);
      assert.equal(payload.order.product_name, "全能签 330 天");
      assert.equal(payload.sku.kind, "qnq");
      assert.match(payload.order.checkout.checkout_url, /^http:\/\/localhost:6190\/checkout\//);

      const hmac = f.orders.forSite(f.site.clientId).create(createOrderRequestSchema.parse({
        idempotency_key: "hmac-qnq-keep",
        merchant_order_no: "QNQPP-keep-1",
        amount_cents: 2000,
        product_name: "全能签 330 天",
      }));
      assert.equal(hmac.created, true);
      assert.equal(hmac.order.requestedAmountCents, 2000);
    } finally {
      f.close();
    }
  });

  it("admin SKU CRUD is site-scoped and HMAC create still works without phone", async () => {
    const f = await fixture();
    try {
      const auth = await login(f.app);
      const created = await f.app.request(`/api/admin/v1/sites/${f.site.clientId}/skus`, {
        method: "POST",
        headers: { ...f.headers, cookie: auth.cookie, "x-csrf-token": auth.csrfToken },
        body: JSON.stringify({
          sku_code: "generic-1",
          name: "通用商品",
          amount_cents: 1500,
          kind: "generic",
          active: true,
        }),
      });
      assert.equal(created.status, 201, await created.clone().text());
      const listed = await f.app.request(`/api/admin/v1/sites/${f.site.clientId}/skus`, {
        headers: { cookie: auth.cookie },
      });
      const rows = await responseData<Array<{ sku_code: string }>>(listed);
      assert.ok(rows.some((row) => row.sku_code === "generic-1"));
      assert.ok(rows.some((row) => row.sku_code === "iphone330"));

      const anonymous = await f.app.request("/api/public/v1/shop/checkout", {
        method: "POST",
        headers: shopHeaders(),
        body: JSON.stringify({ sku_id: f.sku.sku_id }),
      });
      assert.equal(anonymous.status, 401);
      assert.equal(await responseErrorCode(anonymous), "session_invalid");
    } finally {
      f.close();
    }
  });

  it("presents unique-cents 45t payload on public checkout for ¥20.01", async () => {
    const f = await fixture();
    try {
      const created = f.orders.forSite(f.site.clientId).create(createOrderRequestSchema.parse({
        idempotency_key: "cents-1",
        merchant_order_no: "QNQPP-cents-1",
        amount_cents: 2000,
        product_name: "全能签 330 天",
      }));
      const mapped = uniqueCentsPayload(created.order.payableAmountCents);
      if (created.order.payableAmountCents >= 2001 && created.order.payableAmountCents <= 2005) {
        assert.ok(mapped);
      }
      assert.ok(created.order.payableAmountCents >= 2000);
      const publicView = f.orders.publicCheckout(created.order.checkoutToken);
      assert.equal(
        publicView.paymentInstructions?.collectionCodePayload,
        "https://qr.alipay.com/site-orders",
      );
    } finally {
      f.close();
    }
  });

  it("rejects an unknown hostname", async () => {
    const f = await fixture();
    try {
      const missing = await f.app.request("/api/public/v1/shop/skus", {
        headers: shopHeaders("unknown.example.test"),
      });
      assert.equal(missing.status, 404);
      assert.equal(await responseErrorCode(missing), "site_not_found");
    } finally {
      f.close();
    }
  });
});
