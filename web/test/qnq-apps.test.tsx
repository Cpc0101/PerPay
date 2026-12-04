import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { queryClient } from "../src/api/client";
import type { CatalogApp } from "../src/api/qnq-catalog";
import QnqApps from "../src/pages/QnqApps";
import { json } from "./fixtures";

const wallpaper: CatalogApp = {
  id: "carplay-wallpaper",
  name: "CarPlay 壁纸工坊",
  subtitle: "车机壁纸",
  version: "1.9.128",
  size: 45455302,
  bundleId: "com.local.CarPlayWallpaperStudio",
  minIOS: "18.0",
  fileName: "CarPlayWallpaperStudio-1.9.128.ipa",
  ipa: "/ipa/catalog/CarPlayWallpaperStudio-1.9.128.ipa",
  ipaSource: "",
  icon: "",
  releaseNote: "",
  source: "自动同步",
  sourceUrl: "",
  enabled: true,
  updatedAt: "2026-11-30T22:12:00+08:00",
};

function mountQnqApps(rows: CatalogApp[]) {
  let current = rows.map((row) => ({ ...row }));
  const created: Array<{ id: string; appName: string }> = [];
  const updated: Array<{ id: string; name: string }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlString = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
    const url = new URL(urlString, "http://localhost");
    const method = (input instanceof Request ? input.method : init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.pathname === "/api/admin/v1/qnq/apps") {
      return json({ data: current });
    }
    if (method === "POST" && url.pathname === "/api/admin/v1/qnq/apps") {
      const id = url.searchParams.get("id") || "";
      const appName = url.searchParams.get("appName") || "";
      created.push({ id, appName });
      const next: CatalogApp = {
        ...wallpaper,
        id,
        name: appName,
        version: "1.0.0",
        size: 12,
        fileName: url.searchParams.get("name") || `${id}.ipa`,
        ipa: `/ipa/catalog/${id}.ipa`,
        bundleId: "top.minocc.demo",
      };
      current = [...current, next];
      return json({ data: next });
    }
    const ipaMatch = url.pathname.match(/^\/api\/admin\/v1\/qnq\/apps\/([^/]+)\/ipa$/);
    if (method === "POST" && ipaMatch) {
      const id = decodeURIComponent(ipaMatch[1]!);
      updated.push({ id, name: url.searchParams.get("name") || "" });
      current = current.map((row) => row.id === id ? { ...row, version: "2.0.0", fileName: url.searchParams.get("name") || row.fileName } : row);
      return json({ data: current.find((row) => row.id === id)! });
    }
    return json({ error: { code: "not_found", message: url.pathname } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/qnq-apps"]}>
        <Routes>
          <Route path="/qnq-apps" element={<QnqApps />} />
          <Route path="/qnq" element={<h1>应用订单页</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { created, updated };
}

describe("应用列表精选 catalog", () => {
  it("lists catalog.json apps and can add one and update IPA version", async () => {
    const user = userEvent.setup();
    const { created, updated } = mountQnqApps([wallpaper]);
    const table = await screen.findByRole("table");
    expect(table).toHaveAttribute("data-business-table", "qnq-apps");
    expect(screen.getByText("CarPlay 壁纸工坊")).toBeVisible();
    expect(screen.getByText("1.9.128")).toBeVisible();
    expect(screen.getByRole("link", { name: "应用订单" })).toBeVisible();
    expect(screen.getByRole("link", { name: "应用列表" })).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("button", { name: "新增应用" }));
    const createDialog = await screen.findByRole("dialog", { name: "新增精选应用" });
    await user.type(screen.getByPlaceholderText("id，如 nestvane"), "nestvane");
    await user.type(screen.getByPlaceholderText("应用名称"), "Nestvane");
    const ipa = new File(["PK"], "Nestvane-2.1.ipa", { type: "application/octet-stream" });
    await user.upload(screen.getByLabelText("选择 IPA"), ipa);
    await user.click(screen.getByRole("button", { name: "创建" }));
    await waitFor(() => expect(created).toEqual([{ id: "nestvane", appName: "Nestvane" }]));
    await waitFor(() => expect(screen.getByText("Nestvane")).toBeVisible());
    expect(screen.queryByRole("dialog", { name: "新增精选应用" })).not.toBeInTheDocument();
    expect(createDialog).not.toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "更新版本" })[0]!);
    await screen.findByRole("dialog", { name: "更新 CarPlay 壁纸工坊" });
    const nextIpa = new File(["PK2"], "CarPlayWallpaperStudio-2.0.0.ipa", { type: "application/octet-stream" });
    await user.upload(screen.getByLabelText("选择新 IPA"), nextIpa);
    await user.click(screen.getByRole("button", { name: "更新" }));
    await waitFor(() => expect(updated).toEqual([{ id: "carplay-wallpaper", name: "CarPlayWallpaperStudio-2.0.0.ipa" }]));
    await waitFor(() => expect(screen.getByText("2.0.0")).toBeVisible());
  });
});
