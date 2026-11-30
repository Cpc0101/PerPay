import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useLocation } from "react-router";
import { Ticket } from "lucide-react";
import { ListLayout } from "@/components/list-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/admin-empty";
import { QueryView } from "@/components/request-state";
import { useWorkspace } from "@/workspace";
import { workspaceScope } from "@/lib/workspace-scope";
import { money, dateTime } from "@/lib/format";
import { Link } from "@/navigation";
import {
  SHOP_STATUS_LABELS,
  SHOP_STATUSES,
  listShopOrders,
  patchShopOrder,
  type ShopOrder,
  type ShopStatus,
} from "@/api/qnq-shop";
import { ApiError } from "@/api/client";

const shopFilterOptions = [
  { value: "", label: "全部店内状态" },
  ...SHOP_STATUSES.map((value) => ({ value, label: SHOP_STATUS_LABELS[value] })),
];

const badgeVariant: Record<ShopStatus, "secondary" | "warning" | "success" | "outline" | "destructive"> = {
  queued: "secondary",
  paying: "warning",
  paid: "success",
  minted: "outline",
  redeemed: "success",
  closed: "secondary",
  risk: "destructive",
};

const transitionLabels: Record<ShopStatus, string> = {
  queued: "改回待支付",
  paying: "标为收款中",
  paid: "标为已收款",
  minted: "标为已发卡",
  redeemed: "标为已兑换",
  closed: "关闭订单",
  risk: "标为风控",
};

function shopQueryKey(clientId: string | null, status: string, q: string) {
  return ["qnq-shop-orders", clientId, status, q] as const;
}

export default function QnqOrders() {
  const location = useLocation();
  const workspace = useWorkspace();
  const clientId = workspaceScope(location.pathname).clientId ? workspace.clientId : null;
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [keyword, setKeyword] = useState("");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const shopStatus = (SHOP_STATUSES as readonly string[]).includes(status)
    ? status as ShopStatus
    : undefined;
  const query = useQuery({
    queryKey: shopQueryKey(clientId, status, keyword),
    queryFn: ({ signal }) => listShopOrders(clientId, { shopStatus, q: keyword || undefined }, signal),
  });
  const mutation = useMutation({
    mutationFn: (input: { orderId: string; body: Parameters<typeof patchShopOrder>[2] }) =>
      patchShopOrder(clientId, input.orderId, input.body),
    onSuccess: (row) => {
      setError("");
      setMessage(`${row.merchant_order_no} → ${SHOP_STATUS_LABELS[row.shop_status]}`);
      void queryClient.invalidateQueries({ queryKey: ["qnq-shop-orders"] });
    },
    onError: (err) => {
      setMessage("");
      setError(err instanceof ApiError ? err.message : String(err));
    },
  });
  const counts = useMemo(() => {
    const rows = query.data ?? [];
    return {
      total: rows.length,
      paying: rows.filter((row) => row.shop_status === "paying").length,
      paid: rows.filter((row) => row.shop_status === "paid").length,
      minted: rows.filter((row) => row.shop_status === "minted").length,
      redeemed: rows.filter((row) => row.shop_status === "redeemed").length,
      closed: rows.filter((row) => row.shop_status === "closed").length,
      risk: rows.filter((row) => row.shop_status === "risk").length,
    };
  }, [query.data]);

  return (
    <ListLayout className="w-full" data-business-list="qnq-orders">
      <div className="flex min-w-0 flex-col gap-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Ticket className="size-5" />
              全能签订单
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              店主在这里看支付意图和状态流转，不必先选网站。兑换码与 UDID 仍由全能签发放；关闭后全能签侧不再签名、不再接收上传。
              不要在这里做 Apple 签名，也不要预生成一堆未用卡密。本站收银台订单与 QNQ 历史导入都会列出。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Stat label="本页订单" value={counts.total} />
          <Stat label="收款中" value={counts.paying} />
          <Stat label="已收款" value={counts.paid} />
          <Stat label="已发卡" value={counts.minted} />
          <Stat label="已兑换" value={counts.redeemed} />
          <Stat label="已关闭" value={counts.closed} />
          <Stat label="风控" value={counts.risk} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索商户订单号 / 商品名"
            className="min-w-48 flex-1"
            onKeyDown={(event) => {
              if (event.key === "Enter") setKeyword(draft.trim());
            }}
          />
          <Button type="button" onClick={() => setKeyword(draft.trim())}>搜索</Button>
          <Button type="button" variant="outline" onClick={() => { setDraft(""); setKeyword(""); setStatus(""); }}>
            刷新
          </Button>
          <Select items={shopFilterOptions} value={status} onValueChange={(value) => setStatus(value ?? "")}>
            <SelectTrigger aria-label="店内状态筛选" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {shopFilterOptions.map((item) => (
                  <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        {message ? <p className="text-sm text-sky-400">{message}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <QueryView query={query}>
          {(rows) =>
            rows.length ? (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full min-w-[960px] text-left text-sm" data-business-table="qnq-orders">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">商户订单号</th>
                      <th className="px-3 py-2 font-medium">套餐</th>
                      <th className="px-3 py-2 font-medium">应付</th>
                      <th className="px-3 py-2 font-medium">店内状态</th>
                      <th className="px-3 py-2 font-medium">收款</th>
                      <th className="px-3 py-2 font-medium">时间</th>
                      <th className="px-3 py-2 font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <ShopRow
                        key={row.order_id}
                        row={row}
                        pending={mutation.isPending}
                        onPatch={(body) => mutation.mutate({ orderId: row.order_id, body })}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>还没有全能签订单</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  用户从全能签跳转收银台后，订单会出现在这里。QNQ 历史订单导入后也会列在本页。未用卡密库存不会在本页出现。
                </EmptyContent>
              </Empty>
            )
          }
        </QueryView>
      </div>
    </ListLayout>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-24 rounded-lg bg-muted px-3 py-2">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function ShopRow({
  row,
  pending,
  onPatch,
}: {
  row: ShopOrder;
  pending: boolean;
  onPatch: (body: { shop_status?: ShopStatus; apple_processing?: boolean }) => void;
}) {
  return (
    <tr className="border-t border-border align-top">
      <td className="px-3 py-3">
        {row.origin === "qnq_history" ? (
          <span className="font-mono">{row.merchant_order_no}</span>
        ) : (
          <Link to={"/orders/" + row.order_id} className="font-mono text-sky-400 hover:underline">
            {row.merchant_order_no}
          </Link>
        )}
        <div className="mt-1 text-xs text-muted-foreground">
          {row.origin === "qnq_history" ? "历史导入" : null}
          {row.origin !== "qnq_history" && row.checkout_url ? (
            <a href={row.checkout_url} className="hover:underline" target="_blank" rel="noreferrer">收银台</a>
          ) : null}
          {row.display_code_suffix ? `${row.origin === "qnq_history" || row.checkout_url ? " · " : ""}码尾 ${row.display_code_suffix}` : ""}
        </div>
      </td>
      <td className="px-3 py-3">{row.product_name}</td>
      <td className="px-3 py-3 tabular-nums">{money(row.payable_amount_cents)}</td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap gap-1">
          <Badge variant={badgeVariant[row.shop_status]}>{SHOP_STATUS_LABELS[row.shop_status]}</Badge>
          {row.origin === "qnq_history" ? <Badge variant="outline">历史导入</Badge> : null}
          {row.apple_processing ? <Badge variant="warning">设备处理中</Badge> : null}
        </div>
      </td>
      <td className="px-3 py-3 text-xs text-muted-foreground">
        {row.origin === "qnq_history"
          ? "非本站收款"
          : row.payment_status === "CONFIRMED" ? "收款已确认" : row.payment_status === "DISPUTED" ? "收款有争议" : "待付款"}
        <div>
          {row.origin === "qnq_history"
            ? "QNQ 历史"
            : row.checkout_status === "OPEN" ? "收银台开着" : row.checkout_status === "EXPIRED" ? "收银台过期" : "收银台关闭"}
        </div>
      </td>
      <td className="px-3 py-3 text-xs text-muted-foreground">{dateTime(row.created_at)}</td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap gap-1">
          {row.allowed_transitions.map((next) => (
            <Button
              key={next}
              type="button"
              size="xs"
              variant={next === "closed" || next === "risk" ? "outline" : "default"}
              disabled={pending}
              onClick={() => onPatch({ shop_status: next })}
            >
              {transitionLabels[next]}
            </Button>
          ))}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={pending}
            onClick={() => onPatch({ apple_processing: !row.apple_processing })}
          >
            {row.apple_processing ? "清除处理中" : "标设备处理中"}
          </Button>
        </div>
      </td>
    </tr>
  );
}
