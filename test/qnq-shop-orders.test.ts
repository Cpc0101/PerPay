import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { login, postFinancial, responseData, responseErrorCode, withHttpFixture } from "./reconciliation-http-fixture.ts";
import { allowedTransitions, deriveShopStatus } from "../src/qnq/shop-orders.ts";

describe("QNQ shop order overlay", () => {
  it("derives 收款中 / 已收款 / 风控 from PerPay payment state", () => {
    assert.equal(deriveShopStatus({
      paymentStatus: "UNPAID", checkoutStatus: "OPEN", expiresAt: 2, now: 1,
    }), "paying");
    assert.equal(deriveShopStatus({
      paymentStatus: "CONFIRMED", checkoutStatus: "OPEN", expiresAt: 2, now: 1,
    }), "paid");
    assert.equal(deriveShopStatus({
      paymentStatus: "DISPUTED", checkoutStatus: "OPEN", expiresAt: 2, now: 1,
    }), "risk");
    assert.equal(deriveShopStatus({
      paymentStatus: "UNPAID", checkoutStatus: "EXPIRED", expiresAt: 1, now: 2,
    }), "queued");
    assert.deepEqual(allowedTransitions("queued"), ["paying", "paid", "closed", "risk"]);
  });

  it("lists unpaid checkout orders as 收款中 and lets the shop close them", async () => {
    await withHttpFixture(async (fixture) => {
      const created = fixture.createOrder("qnq-shop", 1990);
      const anonymous = await fixture.app.request("/api/admin/v1/qnq/orders");
      assert.equal(anonymous.status, 401);
      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/orders", { headers: { cookie: auth.cookie } });
      assert.equal(listed.status, 200);
      const rows = await responseData<Array<Record<string, unknown>>>(listed);
      const row = rows.find((item) => item.order_id === created.orderId);
      assert.ok(row);
      assert.equal(row.shop_status, "paying");
      assert.equal(row.shop_status_source, "derived");
      assert.equal(String(row.checkout_url).startsWith("http://localhost:6190/"), true);
      assert.deepEqual(row.allowed_transitions, ["paid", "closed", "risk"]);

      const paidTooSoon = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${created.orderId}/status`,
        auth,
        { shop_status: "paid" },
      );
      assert.equal(paidTooSoon.status, 409);
      assert.equal(await responseErrorCode(paidTooSoon), "match_state_conflict");

      const closed = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${created.orderId}/status`,
        auth,
        { shop_status: "closed" },
      );
      assert.equal(closed.status, 200);
      const closedRow = await responseData<Record<string, unknown>>(closed);
      assert.equal(closedRow.shop_status, "closed");
      assert.deepEqual(closedRow.allowed_transitions, []);

      const reopen = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${created.orderId}/status`,
        auth,
        { shop_status: "paying" },
      );
      assert.equal(reopen.status, 409);
      assert.equal(await responseErrorCode(reopen), "operation_conflict");
    });
  });

  it("lets the shop mark minted after PerPay confirms payment", async () => {
    await withHttpFixture(async (fixture) => {
      const settlement = fixture.createSettlement("qnq-paid", 1990);
      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/orders", { headers: { cookie: auth.cookie } });
      const rows = await responseData<Array<Record<string, unknown>>>(listed);
      const row = rows.find((item) => item.order_id === settlement.order.orderId);
      assert.equal(row?.shop_status, "paid");

      const minted = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${settlement.order.orderId}/status`,
        auth,
        { shop_status: "minted", display_code_suffix: "C82Q" },
      );
      assert.equal(minted.status, 200);
      const mintedRow = await responseData<Record<string, unknown>>(minted);
      assert.equal(mintedRow.shop_status, "minted");
      assert.equal(mintedRow.display_code_suffix, "C82Q");

      const redeemed = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${settlement.order.orderId}/status`,
        auth,
        { shop_status: "redeemed", apple_processing: true },
      );
      assert.equal(redeemed.status, 200);
      const redeemedRow = await responseData<Record<string, unknown>>(redeemed);
      assert.equal(redeemedRow.shop_status, "redeemed");
      assert.equal(redeemedRow.apple_processing, true);
    });
  });
});
