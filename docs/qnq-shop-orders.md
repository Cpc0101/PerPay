<!-- SPDX-License-Identifier: MIT -->

# 全能签订单（QNQ 二开）

本 fork 在 PerPay 后台增加「全能签」店主订单列表，用来替代 QNQ 网页后台里几乎不可用的订单管理。兑换码发放、UDID、Apple 签名仍留在全能签。

不要把本分支部署到现网 `pay.minocc.top` / `/opt/perpay`，除非店主明确要求切换。

## 店内状态

| 状态 | 中文 | 来源 |
| --- | --- | --- |
| `queued` | 待支付 | 收银台已结束但仍未确认收款（支付意图还在） |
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

## API

- `GET /api/admin/v1/qnq/orders`
- `POST /api/admin/v1/qnq/orders/:orderId/status`

后台路径：`/admin/qnq/`（网站范围 `/admin/sites/:id/qnq/`）。
