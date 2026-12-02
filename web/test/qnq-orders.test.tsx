import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { queryClient } from "../src/api/client";
import type { ShopOrder } from "../src/api/qnq-shop";
import QnqOrders from "../src/pages/QnqOrders";
import { json } from "./fixtures";

const paidPending: ShopOrder = {
  order_id: "11111111-1111-4111-8111-111111111111",
  api_client_id: "site_a",
  merchant_order_no: "QNQPP20261201-1107",
  product_name: "全能签40天",
  requested_amount_cents: 2000,
  payable_amount_cents: 2001,
  received_amount_cents: 2001,
  payment_status: "CONFIRMED",
  checkout_status: "CLOSED",
  shop_status: "paid",
  shop_status_source: "derived",
  origin: "perpay",
  apple_processing: false,
  review_status: "pending",
  display_code: "QNQ-G53J-LUQL-KRP7",
  display_code_suffix: "KRP7",
  display_udid: "00008130-000C699C22D8001C",
  shop_note: null,
  checkout_url: null,
  created_at: "2026-12-01T06:00:00.000Z",
  expires_at: "2026-12-01T07:00:00.000Z",
  closed_at: null,
  allowed_transitions: ["minted", "redeemed", "closed", "risk"],
};

function mountQnqOrders(rows: ShopOrder[]) {
  let current = rows.map((row) => ({ ...row }));
  const patches: Array<{ orderId: string; body: Partial<ShopOrder> }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlString = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
    const url = new URL(urlString, "http://localhost");
    const method = (input instanceof Request ? input.method : init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.pathname === "/api/admin/v1/qnq/orders") {
      expect(url.searchParams.get("shop_status")).toBe("received");
      return json({ data: current });
    }
    const statusMatch = url.pathname.match(/^\/api\/admin\/v1\/qnq\/orders\/([^/]+)\/status$/);
    if (method === "POST" && statusMatch) {
      const raw = input instanceof Request ? await input.json() : JSON.parse(String(init?.body ?? "{}"));
      const body = raw as Partial<ShopOrder>;
      const orderId = decodeURIComponent(statusMatch[1]!);
      patches.push({ orderId, body });
      current = current.map((row) => row.order_id === orderId ? { ...row, ...body } : row);
      const updated = current.find((row) => row.order_id === orderId)!;
      return json({ data: updated });
    }
    return json({ error: { code: "not_found", message: url.pathname } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/qnq"]}>
        <Routes>
          <Route path="/qnq" element={<QnqOrders />} />
          <Route path="/orders/:orderId" element={<h1>订单详情</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetchMock, patches };
}

describe("应用订单审核状态", () => {
  it("shows only the current review badge and switches it in a secondary dialog", async () => {
    const user = userEvent.setup();
    const { patches } = mountQnqOrders([paidPending]);
    const table = await screen.findByRole("table");
    expect(table).toHaveAttribute("data-business-table", "qnq-orders");
    const cell = table.querySelector('[data-review-status="pending"]') as HTMLElement;
    expect(cell).toBeTruthy();
    expect(within(cell).getByRole("button", { name: "当前审核状态：审核中，点击切换" })).toBeVisible();
    expect(within(cell).queryByText("审核通过")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "已发卡" })).toBeVisible();
    expect(screen.getByRole("button", { name: "关闭" })).toBeVisible();

    await user.click(within(cell).getByRole("button", { name: "当前审核状态：审核中，点击切换" }));
    const dialog = await screen.findByRole("dialog", { name: "切换审核状态" });
    expect(within(dialog).getByText(/审核中时买家看加群/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "审核中（当前）" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(dialog).getByRole("button", { name: "审核通过" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => {
      expect(patches).toEqual([{
        orderId: paidPending.order_id,
        body: { review_status: "approved" },
      }]);
    });

    const approvedCell = await waitFor(() => {
      const next = table.querySelector('[data-review-status="approved"]');
      expect(next).toBeTruthy();
      return next as HTMLElement;
    });
    expect(within(approvedCell).getByRole("button", { name: "当前审核状态：审核通过，点击切换" })).toBeVisible();
    expect(within(approvedCell).queryByText("审核中")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "已发卡" })).toBeVisible();
    expect(screen.getByRole("button", { name: "关闭" })).toBeVisible();
  });
});
