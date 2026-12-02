import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useLocation } from "react-router";
import { Copy, Ticket } from "lucide-react";
import { ListLayout, ListToolbarPart } from "@/components/list-layout";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/admin-empty";
import { QueryView } from "@/components/request-state";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin-dialog";
import { useWorkspace } from "@/workspace";
import { workspaceScope } from "@/lib/workspace-scope";
import { money, dateTime } from "@/lib/format";
import { Link } from "@/navigation";
import {
  RECEIVED_SHOP_STATUS,
  REVIEW_STATUSES,
  REVIEW_STATUS_LABELS,
  SHOP_STATUS_LABELS,
  SHOP_STATUSES,
  listShopOrders,
  patchShopOrder,
  type ReviewStatus,
  type ShopOrder,
  type ShopStatus,
} from "@/api/qnq-shop";
import { ApiError } from "@/api/client";

const shopFilterOptions = [
  { value: RECEIVED_SHOP_STATUS, label: "已收款" },
  { value: "", label: "全部状态" },
  ...SHOP_STATUSES.filter((value) => value !== "closed" && value !== "paid").map((value) => ({
    value,
    label: SHOP_STATUS_LABELS[value],
  })),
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
  queued: "待支付",
  paying: "收款中",
  paid: "已收款",
  minted: "已发卡",
  redeemed: "已兑换",
  closed: "关闭",
  risk: "风控",
};

function shopQueryKey(clientId: string | null, status: string, q: string) {
  return ["qnq-shop-orders", clientId, status, q] as const;
}

export default function QnqOrders() {
  const location = useLocation();
  const workspace = useWorkspace();
  const clientId = workspaceScope(location.pathname).clientId ? workspace.clientId : null;
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(RECEIVED_SHOP_STATUS);
  const [keyword, setKeyword] = useState("");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const shopStatus = status === RECEIVED_SHOP_STATUS
    ? RECEIVED_SHOP_STATUS
    : (SHOP_STATUSES as readonly string[]).includes(status)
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
      const review = REVIEW_STATUS_LABELS[row.review_status];
      setMessage(`${row.merchant_order_no} → ${SHOP_STATUS_LABELS[row.shop_status]} · ${review}`);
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
      redeemed: rows.filter((row) => row.shop_status === "redeemed").length,
      minted: rows.filter((row) => row.shop_status === "minted").length,
      paying: rows.filter((row) => row.shop_status === "paying" || row.shop_status === "queued").length,
    };
  }, [query.data]);

  return (
    <ListLayout className="w-full" data-business-list="qnq-orders">
      <ListToolbarPart area="leading">
        <div className="flex min-w-0 items-center gap-2">
          <Ticket className="size-4 text-muted-foreground" />
          <span className="truncate text-sm font-medium">应用订单</span>
          {query.data ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {counts.total} 笔
              {counts.redeemed ? ` · 已兑换 ${counts.redeemed}` : ""}
              {counts.minted ? ` · 已发卡 ${counts.minted}` : ""}
              {counts.paying ? ` · 待收 ${counts.paying}` : ""}
            </span>
          ) : null}
        </div>
      </ListToolbarPart>
      <ListToolbarPart>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索兑换码 / 订单号 / UDID"
            className="min-w-48 flex-1 bg-background"
            onKeyDown={(event) => {
              if (event.key === "Enter") setKeyword(draft.trim());
            }}
          />
          <Button type="button" size="sm" onClick={() => setKeyword(draft.trim())}>搜索</Button>
          <Select items={shopFilterOptions} value={status} onValueChange={(value) => setStatus(value ?? "")}>
            <SelectTrigger aria-label="店内状态筛选" className="w-32">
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
      </ListToolbarPart>
      <div className="flex min-w-0 flex-col gap-3 p-4">
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <QueryView query={query}>
          {(rows) =>
            rows.length ? (
              <div className="overflow-hidden rounded-lg border bg-card">
                <Table containerLabel="应用订单" data-business-table="qnq-orders" className="min-w-[980px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>订单号</TableHead>
                      <TableHead>兑换码</TableHead>
                      <TableHead>UDID</TableHead>
                      <TableHead>套餐</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>审核状态</TableHead>
                      <TableHead>金额</TableHead>
                      <TableHead>时间</TableHead>
                      <TableHead className="w-0"> </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <ShopRow
                        key={row.order_id}
                        row={row}
                        pending={mutation.isPending}
                        onPatch={(body) => mutation.mutate({ orderId: row.order_id, body })}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>还没有应用订单</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  用兑换码或订单号搜索。历史关闭单不会出现在这里。
                </EmptyContent>
              </Empty>
            )
          }
        </QueryView>
      </div>
    </ListLayout>
  );
}

function ShopRow({
  row,
  pending,
  onPatch,
}: {
  row: ShopOrder;
  pending: boolean;
  onPatch: (body: { shop_status?: ShopStatus; apple_processing?: boolean; review_status?: ReviewStatus }) => void;
}) {
  const code = row.display_code || row.display_code_suffix;
  const reviewStatus: ReviewStatus = row.review_status === "approved" ? "approved" : "pending";
  const actions = row.origin === "qnq_history"
    ? []
    : row.allowed_transitions.filter((next) => next !== "closed" || row.origin !== "qnq_history");
  return (
    <TableRow>
      <TableCell>
        {row.origin === "qnq_history" ? (
          <span className="font-mono text-[13px]">{row.merchant_order_no}</span>
        ) : (
          <Link to={"/orders/" + row.order_id} className="font-mono text-[13px] text-primary hover:underline">
            {row.merchant_order_no}
          </Link>
        )}
      </TableCell>
      <TableCell>
        {code ? <CopyCode value={code} /> : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell>
        {row.display_udid
          ? <span className="font-mono text-[12px]">{row.display_udid}</span>
          : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell>{row.product_name}</TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant={badgeVariant[row.shop_status]}>{SHOP_STATUS_LABELS[row.shop_status]}</Badge>
          {row.apple_processing ? <Badge variant="warning">处理中</Badge> : null}
        </div>
      </TableCell>
      <TableCell data-review-status={reviewStatus}>
        <ReviewStatusControl
          merchantOrderNo={row.merchant_order_no}
          pending={pending}
          reviewStatus={reviewStatus}
          onPatch={onPatch}
        />
      </TableCell>
      <TableCell className="tabular-nums">{money(row.payable_amount_cents)}</TableCell>
      <TableCell className="text-xs text-muted-foreground">{dateTime(row.created_at)}</TableCell>
      <TableCell>
        {actions.length ? (
          <div className="flex flex-wrap justify-end gap-1">
            {actions.map((next) => (
              <Button
                key={next}
                type="button"
                size="xs"
                variant={next === "closed" || next === "risk" ? "outline" : "ghost"}
                disabled={pending}
                onClick={() => onPatch({ shop_status: next })}
              >
                {transitionLabels[next]}
              </Button>
            ))}
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function ReviewStatusControl({
  merchantOrderNo,
  pending,
  reviewStatus,
  onPatch,
}: {
  merchantOrderNo: string;
  pending: boolean;
  reviewStatus: ReviewStatus;
  onPatch: (body: { review_status: ReviewStatus }) => void;
}) {
  const [open, setOpen] = useState(false);
  const label = REVIEW_STATUS_LABELS[reviewStatus];
  return (
    <Dialog open={open} onOpenChange={setOpen} presentation="dialog">
      <Badge
        variant={reviewStatus === "approved" ? "success" : "warning"}
        render={<button type="button" disabled={pending} />}
        className="cursor-pointer"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`当前审核状态：${label}，点击切换`}
        onClick={() => { if (!pending) setOpen(true); }}
      >
        {label}
      </Badge>
      <DialogContent kind="compact">
        <DialogHeader>
          <DialogTitle>切换审核状态</DialogTitle>
          <DialogDescription>
            {merchantOrderNo}。审核中时买家看加群，审核通过后可下载。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="gap-2">
          {REVIEW_STATUSES.map((status) => (
            <Button
              key={status}
              type="button"
              variant={status === reviewStatus ? "secondary" : "outline"}
              disabled={pending}
              aria-pressed={status === reviewStatus}
              onClick={() => {
                if (status !== reviewStatus) onPatch({ review_status: status });
                setOpen(false);
              }}
            >
              {REVIEW_STATUS_LABELS[status]}
              {status === reviewStatus ? "（当前）" : ""}
            </Button>
          ))}
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyCode({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[13px] hover:bg-muted/80"
      title="复制兑换码"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {value}
      <Copy className="size-3 opacity-60" />
      {copied ? <span className="text-[10px] text-muted-foreground">已复制</span> : null}
    </button>
  );
}
