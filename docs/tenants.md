<!-- SPDX-License-Identifier: MIT -->

# 多租户 SKU 与手机号结账

一个 PerPay 实例对应多个业务网站；**每个业务网站就是一个租户**。公开 hostname 映射到租户，每个租户有自己的 SKU 与价格。店内结账按 SKU 行上的金额创建原生订单，走该网站已配置的收款账号、加价与查账。SKU `kind=qnq` 仍会出现在后台「应用订单」；全能签网站 HMAC `/checkout` **不**要求手机号，也不改签名协议。

后台入口：选中业务网站后打开 **租户 SKU**（`/admin/sites/:id/skus`）。

## 租户解析

公开商店与 JSON 接口按以下顺序取 hostname（去端口、小写）：

1. 查询参数 `?hostname=`
2. `X-Forwarded-Host` 第一项
3. `Host`

收银台 URL 仍是 `PERPAY_PUBLIC_URL`（现网 `https://pay.minocc.top/checkout/pct1_…`）。QNQ 网站 Host 是 `qnq.minocc.top`，向 PerPay 拉 SKU 时必须带 `?hostname=qnq.minocc.top`。

绑定域名：`PUT /api/admin/v1/sites/:clientId/tenant-hostnames`，body `{ "hostnames": ["qnq.minocc.top"] }`。

## SKU

| 字段 | 说明 |
| --- | --- |
| `sku_code` | 租户内唯一，如 `iphone330` |
| `name` | 收银台商品名 |
| `amount_cents` | 下单金额，**不接受客户端报价** |
| `kind` | `generic` 仅收款；`qnq` 进应用订单列表 |
| `active` | 停售不出现在公开目录 |

公开目录：`GET /api/public/v1/shop/skus?hostname=qnq.minocc.top`（可选 `sku_code=`）。

店内结账：登录后 `POST /api/public/v1/shop/checkout` `{ "sku_id" }`，303/201 到现有 `/checkout/{token}`。HTML 入口为 `/shop`。

## 手机号登录

首次校验验证码即注册，之后同一号码即登录。会话 cookie `perpay_shop_session`（HTTPS 下为 `__Host-perpay_shop_session`），HttpOnly、SameSite=Lax。验证码 5 分钟过期，同一号码 60 秒内不可重发，每小时最多 8 次。

### 短信环境变量

| 变量 | 作用 |
| --- | --- |
| `PERPAY_SMS_URL` | 若设置，则 `POST` JSON `{phone,code,tenant,hostname}`。可带 `Authorization: Bearer ${PERPAY_SMS_TOKEN}`。 |
| `PERPAY_SMS_TOKEN` | 可选。上述 URL 的 Bearer。 |
| `PERPAY_SMS_STUB_ECHO` | 仅当 **未** 配置 `PERPAY_SMS_URL` 时有意义。`true` 时 JSON 含 `debug_code`（本地/测试用，现网不要开）。 |

未配置 `PERPAY_SMS_URL` 时使用 **stub**：生成 6 位码、写入摘要、打 `sms_stub` 日志（默认不回显验证码）。现网 overlay 容器把这些变量写进 `app` 的 environment 即可，不必改官方 `docker-compose.yml`。

## 与 QNQ HMAC 的关系

全能签购买仍走 `POST /api/v1/orders` HMAC。金额由 QNQ `salePackageAmount` 优先读取本租户公开 SKU，失败则回退 `data.json`。不要把店内 `SHOP…` 商户单号通知到 QNQ `/webhooks/perpay`（QNQ 本地没有对应 checkout 会 `410`）。

¥20.01–¥20.05 的 unique-cents 45t 经营码替换仍只作用在公开收银台展示，不改账号上的 2m 经营码。
