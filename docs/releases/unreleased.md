<!-- SPDX-License-Identifier: MIT -->

# 待发布变更

当前源码版本 `1.0.0`。数据库结构版本（schema）为 53，兼容范围为 24—53；对应版本说明为 [1.0.0](v1.0.0.md)。

RC5 以来的功能、修复和升级步骤已归并到 [1.0.0 说明](v1.0.0.md)，主要变化见[变更日志](../../CHANGELOG.md#100)。

## 待发布改动

- 后台「全能签」订单列表与店内状态流转（见 [qnq-shop-orders.md](../qnq-shop-orders.md)）。结构版本 53：历史订单可写入覆盖层而不发明 `payment_orders`；侧栏「全能签」固定打开 `/admin/qnq/`。
