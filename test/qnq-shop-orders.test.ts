import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { API_SECRET, login, postFinancial, responseData, responseErrorCode, withHttpFixture } from "./reconciliation-http-fixture.ts";
import { displayCodeSuffix, historyOrderId, importQnqHistoryOrders, mapQnqShopStatus } from "../src/qnq/import-history.ts";
import { allowedTransitions, deriveShopStatus } from "../src/qnq/shop-orders.ts";
import { signApiRequest } from "../src/security/api-signature.ts";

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
    }), "closed");
    assert.deepEqual(allowedTransitions("queued"), ["paying", "paid", "closed", "risk"]);
    assert.deepEqual(allowedTransitions("paid"), ["minted", "redeemed", "closed", "risk"]);
    assert.deepEqual(allowedTransitions("closed"), []);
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
      assert.equal(row.origin, "perpay");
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

  it("maps QNQ paid/closed/ready onto shop states without inventing PerPay payments", () => {
    assert.equal(mapQnqShopStatus({ status: "closed" }), "closed");
    assert.equal(mapQnqShopStatus({ status: "ready", code: "QNQ-AAAA-BBBB-C82Q", udid: "00008120" }), "redeemed");
    assert.equal(mapQnqShopStatus({ status: "paid", code: "QNQ-AAAA-BBBB-C82Q", udid: "00008120" }), "redeemed");
    assert.equal(mapQnqShopStatus({ status: "paid", code: "QNQ-AAAA-BBBB-C82Q" }), "minted");
    assert.equal(mapQnqShopStatus({ status: "paid" }), "paid");
    assert.equal(displayCodeSuffix("QNQ-VFRQ-HMYK-C82Q"), "C82Q");
    assert.match(historyOrderId("QNQ20261130-1045"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(historyOrderId("QNQ20261130-1045"), historyOrderId("QNQ20261130-1045"));
  });

  it("lists QNQ history overlay rows when payment_orders is empty", async () => {
    await withHttpFixture(async (fixture) => {
      const imported = importQnqHistoryOrders(fixture.database, {
        apiClientId: "default",
        now: fixture.baseTime,
        orders: [
          {
            no: "QNQ20261130-1045",
            status: "paid",
            packageName: "全能签 330 天",
            price: 30,
            createdAt: "2026-11-30T07:54:50.706Z",
            code: "QNQ-HB6T-G5LL-DKD6",
            udid: "00008130001651281821401c",
            channel: "redeem",
          },
          {
            no: "QNQ20261123-1028",
            status: "ready",
            packageName: "全能签尝鲜版",
            price: 19.9,
            createdAt: "2026-11-23T15:08:26.089Z",
            code: "QNQ-C8AL-MP99-LC93",
            udid: "00008120001645180140c01e",
            channel: "redeem",
          },
          {
            no: "QNQ20261123-1025",
            status: "closed",
            packageName: "iPhone 稳定版证书",
            price: 88,
            createdAt: "2026-11-23T06:43:58.546Z",
            closedAt: "2026-11-24T07:36:59.531Z",
            channel: "redeem",
          },
        ],
      });
      assert.equal(imported.imported, 2);
      assert.equal(imported.skipped, 1);
      assert.equal(imported.updated, 0);
      const again = importQnqHistoryOrders(fixture.database, {
        apiClientId: "default",
        now: fixture.baseTime,
        orders: [{ no: "QNQ20261130-1045", status: "paid", code: "QNQ-HB6T-G5LL-DKD6", packageName: "全能签 330 天" }],
      });
      assert.equal(again.imported, 0);
      assert.equal(again.updated, 1);
      assert.equal(again.skipped, 0);
      const paymentCount = fixture.database.read((connection) =>
        (connection.prepare("SELECT COUNT(*) AS c FROM payment_orders").get() as { c: number | bigint }).c,
      );
      assert.equal(Number(paymentCount), 0);

      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/orders", { headers: { cookie: auth.cookie } });
      assert.equal(listed.status, 200);
      const rows = await responseData<Array<Record<string, unknown>>>(listed);
      assert.equal(rows.length, 2);
      const paid = rows.find((row) => row.merchant_order_no === "QNQ20261130-1045");
      const ready = rows.find((row) => row.merchant_order_no === "QNQ20261123-1028");
      const closed = rows.find((row) => row.merchant_order_no === "QNQ20261123-1025");
      assert.equal(paid?.shop_status, "redeemed");
      assert.equal(paid?.origin, "qnq_history");
      assert.equal(paid?.checkout_url, null);
      assert.equal(paid?.display_code, "QNQ-HB6T-G5LL-DKD6");
      assert.equal(paid?.display_code_suffix, "DKD6");
      assert.equal(paid?.display_udid, "00008130-001651281821401C");
      assert.equal(paid?.product_name, "全能签 330 天");
      assert.equal(ready?.shop_status, "redeemed");
      assert.equal(ready?.product_name, "全能签40天");
      assert.equal(closed, undefined);

      const byCode = await fixture.app.request("/api/admin/v1/qnq/orders?q=DKD6", { headers: { cookie: auth.cookie } });
      const codeRows = await responseData<Array<Record<string, unknown>>>(byCode);
      assert.equal(codeRows.length, 1);
      assert.equal(codeRows[0]?.merchant_order_no, "QNQ20261130-1045");
      const byFull = await fixture.app.request("/api/admin/v1/qnq/orders?q=QNQ-C8AL-MP99-LC93", { headers: { cookie: auth.cookie } });
      const fullRows = await responseData<Array<Record<string, unknown>>>(byFull);
      assert.equal(fullRows.length, 1);
      assert.equal(fullRows[0]?.merchant_order_no, "QNQ20261123-1028");
      const byUdid = await fixture.app.request("/api/admin/v1/qnq/orders?q=001651281821401C", { headers: { cookie: auth.cookie } });
      const udidRows = await responseData<Array<Record<string, unknown>>>(byUdid);
      assert.equal(udidRows.length, 1);
      assert.equal(udidRows[0]?.merchant_order_no, "QNQ20261130-1045");
    });
  });

  it("closes unpaid orders past checkout timeout and lists 已收款 by default filter", async () => {
    await withHttpFixture(async (fixture) => {
      const unpaid = fixture.createOrder("qnq-expire", 1990);
      fixture.closeOrder(unpaid.orderId);
      const paid = fixture.createSettlement("qnq-received", 2000);
      const auth = await login(fixture.app);
      const all = await fixture.app.request("/api/admin/v1/qnq/orders", { headers: { cookie: auth.cookie } });
      const allRows = await responseData<Array<Record<string, unknown>>>(all);
      const closed = allRows.find((row) => row.order_id === unpaid.orderId);
      assert.equal(closed?.shop_status, "closed");
      const received = await fixture.app.request("/api/admin/v1/qnq/orders?shop_status=received", { headers: { cookie: auth.cookie } });
      const receivedRows = await responseData<Array<Record<string, unknown>>>(received);
      assert.equal(receivedRows.some((row) => row.order_id === unpaid.orderId), false);
      assert.equal(receivedRows.some((row) => row.order_id === paid.order.orderId), true);
    });
  });

  it("accepts HMAC fulfillment so QNQ can bind redeem code and UDID", async () => {
    await withHttpFixture(async (fixture) => {
      const settlement = fixture.createSettlement("qnq-fulfill", 2000);
      const target = `/api/v1/orders/by-merchant-no/${encodeURIComponent(settlement.order.merchantOrderNo)}/qnq-fulfillment`;
      const body = Buffer.from(JSON.stringify({
        shop_status: "redeemed",
        display_code: "QNQ-TEST-BIND-C82Q",
        display_udid: "00008160000918c63e80000a",
      }));
      const signed = signApiRequest({
        secret: Buffer.from(API_SECRET, "base64url"),
        method: "POST",
        target,
        body,
        clientId: "default",
        timestamp: String(Math.floor(Date.now() / 1000)),
        nonce: randomBytes(32).toString("base64url"),
      });
      const res = await fixture.app.request(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-perpay-signature-version": signed.version,
          "x-perpay-client-id": signed.clientId,
          "x-perpay-timestamp": signed.timestamp,
          "x-perpay-nonce": signed.nonce,
          "x-perpay-signature": signed.signature,
        },
        body,
      });
      const payload = await res.json() as { data?: Record<string, unknown>; error?: { message?: string } };
      assert.equal(res.status, 200, JSON.stringify(payload));
      const row = payload.data ?? {};
      assert.equal(row.shop_status, "redeemed");
      assert.equal(row.display_code, "QNQ-TEST-BIND-C82Q");
      assert.equal(row.display_udid, "00008160-000918C63E80000A");
      assert.equal(row.review_status, "pending");
    });
  });

  it("defaults 审核中 and persists 审核通过 on the overlay", async () => {
    await withHttpFixture(async (fixture) => {
      const settlement = fixture.createSettlement("qnq-review", 2000);
      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/orders", { headers: { cookie: auth.cookie } });
      const rows = await responseData<Array<Record<string, unknown>>>(listed);
      const row = rows.find((item) => item.order_id === settlement.order.orderId);
      assert.equal(row?.review_status, "pending");

      const approved = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${settlement.order.orderId}/status`,
        auth,
        { review_status: "approved" },
      );
      assert.equal(approved.status, 200);
      const approvedRow = await responseData<Record<string, unknown>>(approved);
      assert.equal(approvedRow.review_status, "approved");
      assert.equal(approvedRow.shop_status, "paid");

      const pending = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${settlement.order.orderId}/status`,
        auth,
        { review_status: "pending" },
      );
      assert.equal(pending.status, 200);
      assert.equal((await responseData<Record<string, unknown>>(pending)).review_status, "pending");
    });
  });

  it("lets QNQ HMAC read and write overlay review_status", async () => {
    await withHttpFixture(async (fixture) => {
      const settlement = fixture.createSettlement("qnq-review-hmac", 2000);
      const target = `/api/v1/orders/by-merchant-no/${encodeURIComponent(settlement.order.merchantOrderNo)}/qnq-fulfillment`;
      const body = Buffer.from(JSON.stringify({
        shop_status: "redeemed",
        review_status: "approved",
        display_code: "QNQ-TEST-REVW-C82Q",
      }));
      const signed = signApiRequest({
        secret: Buffer.from(API_SECRET, "base64url"),
        method: "POST",
        target,
        body,
        clientId: "default",
        timestamp: String(Math.floor(Date.now() / 1000)),
        nonce: randomBytes(32).toString("base64url"),
      });
      const posted = await fixture.app.request(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-perpay-signature-version": signed.version,
          "x-perpay-client-id": signed.clientId,
          "x-perpay-timestamp": signed.timestamp,
          "x-perpay-nonce": signed.nonce,
          "x-perpay-signature": signed.signature,
        },
        body,
      });
      assert.equal(posted.status, 200, await posted.text());
      const empty = Buffer.alloc(0);
      const getSigned = signApiRequest({
        secret: Buffer.from(API_SECRET, "base64url"),
        method: "GET",
        target,
        body: empty,
        clientId: "default",
        timestamp: String(Math.floor(Date.now() / 1000)),
        nonce: randomBytes(32).toString("base64url"),
      });
      const got = await fixture.app.request(target, {
        method: "GET",
        headers: {
          "x-perpay-signature-version": getSigned.version,
          "x-perpay-client-id": getSigned.clientId,
          "x-perpay-timestamp": getSigned.timestamp,
          "x-perpay-nonce": getSigned.nonce,
          "x-perpay-signature": getSigned.signature,
        },
      });
      const payload = await got.json() as { data?: Record<string, unknown> };
      assert.equal(got.status, 200, JSON.stringify(payload));
      assert.equal(payload.data?.review_status, "approved");
      assert.equal(payload.data?.shop_status, "redeemed");
    });
  });

  it("does not let QNQ HMAC pending overwrite admin 审核通过 on the same redeem", async () => {
    await withHttpFixture(async (fixture) => {
      const settlement = fixture.createSettlement("qnq-review-keep", 2000);
      const auth = await login(fixture.app);
      const approved = await postFinancial(
        fixture.app,
        `/api/admin/v1/qnq/orders/${settlement.order.orderId}/status`,
        auth,
        { review_status: "approved" },
      );
      assert.equal(approved.status, 200);
      assert.equal((await responseData<Record<string, unknown>>(approved)).review_status, "approved");

      const target = `/api/v1/orders/by-merchant-no/${encodeURIComponent(settlement.order.merchantOrderNo)}/qnq-fulfillment`;
      const body = Buffer.from(JSON.stringify({
        shop_status: "redeemed",
        review_status: "pending",
        display_code: "QNQ-KEEP-REVW-C82Q",
      }));
      const signed = signApiRequest({
        secret: Buffer.from(API_SECRET, "base64url"),
        method: "POST",
        target,
        body,
        clientId: "default",
        timestamp: String(Math.floor(Date.now() / 1000)),
        nonce: randomBytes(32).toString("base64url"),
      });
      const posted = await fixture.app.request(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-perpay-signature-version": signed.version,
          "x-perpay-client-id": signed.clientId,
          "x-perpay-timestamp": signed.timestamp,
          "x-perpay-nonce": signed.nonce,
          "x-perpay-signature": signed.signature,
        },
        body,
      });
      const payload = await posted.json() as { data?: Record<string, unknown>; error?: { message?: string } };
      assert.equal(posted.status, 200, JSON.stringify(payload));
      assert.equal(payload.data?.review_status, "approved");
      assert.equal(payload.data?.shop_status, "redeemed");
      assert.equal(payload.data?.display_code, "QNQ-KEEP-REVW-C82Q");
    });
  });
});
