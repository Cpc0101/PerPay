<!-- SPDX-License-Identifier: MIT -->

# 应用订单（QNQ 二开）

本 fork 在 PerPay 后台「全局管理」顶部增加「应用订单」列表（原独立「全能签」入口），用来替代 QNQ 网页后台里几乎不可用的订单管理。兑换码发放、UDID、Apple 签名仍留在全能签。

店主入口是 `/admin/qnq/`，与其它后台页同一套浅色表格。网站设置 / 订单 / 对账仍走原来的范围切换。默认只列出已收款（已收款 / 已发卡 / 已兑换）。待支付超过收银台截止时间会自动关闭。列表展示完整兑换码、UDID 和审核状态，并可用兑换码或 UDID 搜索。审核状态单元格只显示当前状态；点击后在二级弹窗切换「审核中」/「审核通过」（默认审核中）。QNQ 首页据此切换进入微信群 / 下载全能签。关闭与已发卡仍走店内状态列。

## 店内状态

| 状态 | 中文 | 来源 |
| --- | --- | --- |
| `queued` | 待支付 | 仅人工标记；过期未付会自动变成已关闭，不再挂着待支付 |
| `paying` | 收款中 | PerPay 收银台开着、待付款 |
| `paid` | 已收款 | PerPay `PAYMENT_CONFIRMED`，或店主在核账完成后标记 |
| `minted` | 已发卡 | 店主确认全能签已发出**未使用**兑换码 |
| `redeemed` | 已兑换 | 店主确认用户已用码+UDID 绑定 |
| `closed` | 已关闭 | 关闭后不能再签、不能再上传（执行仍在全能签） |
| `risk` | 风控 | 争议、错付、迟付等，对应 PerPay 待处理 |
| 设备处理中 | Apple `PROCESSING` | 仅展示开关，不登记设备、不签名 |

允许的流转：待支付/收款中 → 已收款/关闭/风控；已收款 → 已发卡/关闭/风控；已发卡 → 已兑换/关闭；已兑换 → 关闭。已关闭是终点。未核账成功时不能点「已收款」。

## 仍留在全能签

- 兑换码 `newCode()` / 核销 / 作废
- UDID 采集与设备名额
- IPA 上传、签名、`queued/processing/waiting_device`
- 未用码批量库存（现网已 410，本页也不做）

## 历史导入

QNQ `qnq.db` 里已有的订单可以写入 `qnq_shop_orders` 覆盖层（`source=qnq_history`），**不**写入 `payment_orders`。状态映射：`paid`（已绑码+UDID）→ `redeemed`，`ready` → `redeemed`。已关闭订单不导入、也不保留。兑换码写入 `display_code`，UDID 写入 `display_udid`（均可搜索）。套餐名「全能签尝鲜版」规范为「全能签40天」。

```
node dist/qnq/import-history-cli.js --db /data/perpay.sqlite3 --from orders.json --api-client-id site_…
```

## API

- `GET /api/admin/v1/qnq/orders`（`shop_status=received` 只看已收款）
- `POST /api/admin/v1/qnq/orders/:orderId/status`（可改 `shop_status` / `review_status`）
- `GET` / `POST /api/v1/orders/by-merchant-no/:merchantOrderNo/qnq-fulfillment`（QNQ HMAC：读取或回写兑换码、UDID、已发卡/已兑换、审核状态）

后台路径：`/admin/qnq/`（侧栏「全局管理 → 应用订单」固定进这里；网站范围 `/admin/sites/:id/qnq/` 仍可用）。

租户 SKU（`kind=qnq`）的店内结账仍创建原生 `payment_orders`，因此会出现在本列表。全能签网站 HMAC `/checkout` 不走手机号商店；价格可从公开 SKU 读取，见 [tenants.md](tenants.md)。

## 应用列表（精选 catalog）

侧栏「应用订单」旁的「应用列表」打开 `/admin/qnq-apps/`。列表只读全能签 `catalog.json`（精选应用），与 `GET /api/catalog` 同源。不要把「我的签名」用户上传并进精选。

- 新增应用：上传 IPA，写入 `public/ipa/catalog/` 并追加 `catalog.json`
- 更新版本：给已有 id 上传新 IPA，改 version / size / fileName

配置：PerPay 环境变量 `QNQ_CATALOG_BASE_URL`（默认 `https://qnq.minocc.top`）和 `QNQ_ADMIN_TOKEN`（QNQ `ADMIN_TOKEN`）。

- `GET /api/admin/v1/qnq/apps`
- `POST /api/admin/v1/qnq/apps?id=&appName=&name=file.ipa`
- `POST /api/admin/v1/qnq/apps/:id/ipa?name=file.ipa`
