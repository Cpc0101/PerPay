<!-- SPDX-License-Identifier: MIT -->

# 待发布变更

当前源码版本 `1.0.0`。数据库结构版本（schema）为 58，兼容范围为 24—58；对应版本说明为 [1.0.0](v1.0.0.md)。

RC5 以来的功能、修复和升级步骤已归并到 [1.0.0 说明](v1.0.0.md)，主要变化见[变更日志](../../CHANGELOG.md#100)。

## 待发布改动

- 后台「全局管理」顶部「应用订单」（见 [qnq-shop-orders.md](../qnq-shop-orders.md)）。结构版本 56：覆盖层保存完整兑换码、UDID 与审核状态（默认审核中）；默认只列出已收款；待支付超过收银台截止时间自动关闭；QNQ HMAC 可回写履约与读取审核状态。审核状态单元格只显示当前状态，点击后在二级弹窗切换。
- 后台「应用列表」并列页：列出全能签精选 `catalog.json`（与 `GET /api/catalog` 同源），支持新建精选应用与更新 IPA 版本；不合并「我的签名」用户上传。
- 多租户 SKU 与手机号结账（见 [tenants.md](../tenants.md)）。结构版本 57 对齐官方 `checkout_display_v2_contract`，58 增加 hostname / SKU / 手机号 OTP。商店按 hostname 解析租户，结账使用该 SKU 价格与网站收款账号。未配置 `PERPAY_SMS_URL` 时短信为 stub。QNQ HMAC `/checkout` 不变。unique-cents ¥20.01–¥20.05 的 45t 经营码仍只替换收银台展示。
