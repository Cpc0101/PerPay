import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { login, responseData, responseErrorCode, withHttpFixture } from "./reconciliation-http-fixture.ts";
import { QnqCatalogError, type CatalogApp, type QnqCatalogGateway } from "../src/qnq/catalog.ts";
import { PUBLIC_ORIGIN } from "./reconciliation-http-fixture.ts";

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
  icon: "/static/picture/carplay-wallpaper-512.png",
  releaseNote: "注销新",
  source: "自动同步",
  sourceUrl: "",
  enabled: true,
  updatedAt: "2026-11-30T22:12:00+08:00",
};

function memoryCatalog(seed: CatalogApp[] = [wallpaper]): QnqCatalogGateway {
  const apps = seed.map((app) => ({ ...app }));
  return {
    async listApps() {
      return apps.map((app) => ({ ...app }));
    },
    async createApp(input) {
      if (apps.some((app) => app.id === input.id)) {
        throw new QnqCatalogError(409, "operation_conflict", "应用 id 已存在");
      }
      const app: CatalogApp = {
        id: input.id,
        name: input.appName,
        subtitle: input.subtitle || "",
        version: "1.0.0",
        size: input.ipa.byteLength,
        bundleId: "top.minocc.demo",
        minIOS: input.minIOS || "",
        fileName: input.fileName,
        ipa: `/ipa/catalog/${input.fileName}`,
        ipaSource: "",
        icon: input.icon || "",
        releaseNote: input.releaseNote || "",
        source: input.source || "全能签",
        sourceUrl: "",
        enabled: true,
        updatedAt: "2026-12-04T16:00:00+08:00",
      };
      apps.push(app);
      return app;
    },
    async updateIpa(id, input) {
      const index = apps.findIndex((app) => app.id === id);
      if (index < 0) {
        throw new QnqCatalogError(404, "asset_not_found", "应用不存在");
      }
      const next = {
        ...apps[index]!,
        version: "2.0.0",
        size: input.ipa.byteLength,
        fileName: input.fileName,
        ipa: `/ipa/catalog/${input.fileName}`,
        updatedAt: "2026-12-04T16:10:00+08:00",
      };
      apps[index] = next;
      return next;
    },
  };
}

describe("QNQ catalog apps overlay", () => {
  it("lists catalog.json apps through the admin session and not anonymously", async () => {
    await withHttpFixture(async (fixture) => {
      const anonymous = await fixture.app.request("/api/admin/v1/qnq/apps");
      assert.equal(anonymous.status, 401);
    });
    await withHttpFixture({ qnqCatalog: memoryCatalog() }, async (fixture) => {
      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/apps", { headers: { cookie: auth.cookie } });
      assert.equal(listed.status, 200);
      const rows = await responseData<CatalogApp[]>(listed);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.id, "carplay-wallpaper");
      assert.equal(rows[0]?.version, "1.9.128");
      assert.equal(rows.some((row) => String(row.id).includes(":")), false);
    });
  });

  it("creates a catalog app and updates its IPA version", async () => {
    await withHttpFixture({ qnqCatalog: memoryCatalog() }, async (fixture) => {
      const auth = await login(fixture.app);
      const created = await fixture.app.request("/api/admin/v1/qnq/apps?id=nestvane&appName=Nestvane&name=Nestvane-2.1.ipa", {
        method: "POST",
        headers: {
          cookie: auth.cookie,
          origin: PUBLIC_ORIGIN,
          "content-type": "application/octet-stream",
          "x-csrf-token": auth.csrfToken,
        },
        body: Buffer.from("PK-ipa"),
      });
      assert.equal(created.status, 200, await created.clone().text());
      const createdApp = await responseData<CatalogApp>(created);
      assert.equal(createdApp.id, "nestvane");
      assert.equal(createdApp.name, "Nestvane");
      assert.ok(createdApp.ipa.includes("/ipa/catalog/"));

      const updated = await fixture.app.request("/api/admin/v1/qnq/apps/carplay-wallpaper/ipa?name=CarPlayWallpaperStudio-2.0.0.ipa", {
        method: "POST",
        headers: {
          cookie: auth.cookie,
          origin: PUBLIC_ORIGIN,
          "content-type": "application/octet-stream",
          "x-csrf-token": auth.csrfToken,
        },
        body: Buffer.from("PK-new"),
      });
      assert.equal(updated.status, 200, await updated.clone().text());
      const updatedApp = await responseData<CatalogApp>(updated);
      assert.equal(updatedApp.id, "carplay-wallpaper");
      assert.equal(updatedApp.version, "2.0.0");
    });
  });

  it("returns 503 when the QNQ catalog gateway is not configured", async () => {
    await withHttpFixture({ qnqCatalog: null }, async (fixture) => {
      const auth = await login(fixture.app);
      const listed = await fixture.app.request("/api/admin/v1/qnq/apps", { headers: { cookie: auth.cookie } });
      assert.equal(listed.status, 503);
      assert.equal(await responseErrorCode(listed), "settings_unavailable");
    });
  });
});
