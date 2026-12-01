import assert from "node:assert/strict";
import { it } from "node:test";
import { createApp } from "../src/http/app.ts";
import { createOrderRequestSchema } from "../src/orders/model.ts";
import { createSitePaymentFixture } from "./site-payment-fixture.ts";

function readyHealth(now: number, lastErrorCode: string | null, collectionReady: boolean) {
  return {
    state: collectionReady ? "healthy" : "degraded",
    lastSuccessAt: now,
    lastErrorCode,
    collectionReady,
  };
}

function readyBackground(now: number) {
  return {
    ledgerHealth: () => ({
      enabled: true,
      state: "healthy" as const,
      inFlight: false,
      lastAttemptAt: now,
      lastSuccessAt: now,
      lastErrorCode: null,
      consecutiveFailures: 0,
    }),
    reconciliationHealth: () => ({
      enabled: true,
      state: "healthy" as const,
      inFlight: false,
      lastAttemptAt: now,
      lastSuccessAt: now,
      lastErrorCode: null,
      consecutiveFailures: 0,
      pendingOrders: 0,
      continuationPending: false,
    }),
  };
}

it("keeps the public cashier open while a PARTIAL ledger scan reports compensation_continuation", async () => {
  const f = await createSitePaymentFixture();
  try {
    const site = f.createSite("Compensation cashier");
    const created = f.orders.forSite(site.clientId).create(createOrderRequestSchema.parse({
      merchant_order_no: "QNQPP-compensation",
      idempotency_key: "QNQPP-compensation",
      amount_cents: 2000,
      product_name: "全能签 330 天",
    })).order;
    const now = f.now();
    let health = readyHealth(now, "compensation_continuation", true);
    const app = createApp({
      ...f,
      startedAt: new Date(now),
      clock: f.now,
      ...readyBackground(now),
      accountHealth: () => health,
    });
    const api = `/api/public/v1/checkouts/${created.checkoutToken}`;

    const open = await app.request(api);
    assert.equal(open.status, 200, await open.clone().text());
    assert.equal(
      ((await open.json()) as { data: { merchant_order_no: string } }).data.merchant_order_no,
      "QNQPP-compensation",
    );

    health = readyHealth(now, "remote_client_error", false);
    const blocked = await app.request(api);
    assert.equal(blocked.status, 503);
    assert.equal(
      ((await blocked.json()) as { error: { code: string } }).error.code,
      "reconciliation_not_ready",
    );
  } finally {
    f.close();
  }
});
