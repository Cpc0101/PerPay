import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "react-router";
import { Package } from "lucide-react";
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
import { useWorkspace } from "@/workspace";
import { workspaceScope } from "@/lib/workspace-scope";
import { money } from "@/lib/format";
import { ApiError } from "@/api/client";
import {
  createTenantSku,
  listTenantHostnames,
  listTenantSkus,
  saveTenantHostnames,
  updateTenantSku,
  type SkuKind,
} from "@/api/tenant-skus";

export default function TenantSkus() {
  const location = useLocation();
  const workspace = useWorkspace();
  const clientId = workspaceScope(location.pathname).clientId ? workspace.clientId : null;
  const queryClient = useQueryClient();
  const [code, setCode] = useState("iphone330");
  const [name, setName] = useState("全能签 330 天");
  const [amount, setAmount] = useState("20.00");
  const [kind, setKind] = useState<SkuKind>("qnq");
  const [hosts, setHosts] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const skus = useQuery({
    queryKey: ["tenant-skus", clientId],
    queryFn: ({ signal }) => listTenantSkus(clientId, signal),
  });
  const hostnames = useQuery({
    queryKey: ["tenant-hostnames", clientId],
    enabled: Boolean(clientId),
    queryFn: () => listTenantHostnames(clientId!),
  });
  const create = useMutation({
    mutationFn: () => {
      const cents = Math.round(Number(amount) * 100);
      if (!clientId) throw new Error("请先选择业务网站");
      if (!Number.isSafeInteger(cents) || cents < 1) throw new Error("价格无效");
      return createTenantSku(clientId, {
        sku_code: code,
        name,
        amount_cents: cents,
        kind,
        active: true,
      });
    },
    onSuccess: (row) => {
      setError("");
      setMessage(`已保存 ${row.sku_code} · ${money(row.amount_cents)}`);
      void queryClient.invalidateQueries({ queryKey: ["tenant-skus"] });
    },
    onError: (err) => {
      setMessage("");
      setError(err instanceof ApiError ? err.message : String(err));
    },
  });
  const toggle = useMutation({
    mutationFn: (row: { sku_id: string; active: boolean }) =>
      updateTenantSku(clientId, row.sku_id, { active: !row.active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tenant-skus"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : String(err)),
  });
  const saveHosts = useMutation({
    mutationFn: () => saveTenantHostnames(
      clientId!,
      (hosts ?? (hostnames.data ?? []).join(", ")).split(/[\s,]+/).map((item) => item.trim()).filter(Boolean),
    ),
    onSuccess: (next) => {
      setError("");
      setMessage(`已绑定 ${next.join(", ") || "（无域名）"}`);
      void queryClient.invalidateQueries({ queryKey: ["tenant-hostnames"] });
    },
    onError: (err) => {
      setMessage("");
      setError(err instanceof ApiError ? err.message : String(err));
    },
  });

  return (
    <ListLayout className="w-full" data-business-list="tenant-skus">
      <ListToolbarPart area="leading">
        <div className="flex min-w-0 items-center gap-2">
          <Package className="size-4 text-muted-foreground" />
          <span className="truncate text-sm font-medium">租户 SKU</span>
        </div>
      </ListToolbarPart>
      <QueryView query={skus}>
        {(rows) => (
          <>
            {message ? <p className="px-4 text-sm text-muted-foreground">{message}</p> : null}
            {error ? <p className="px-4 text-sm text-destructive">{error}</p> : null}
            {clientId ? (
              <div className="flex flex-col gap-3 px-4 py-3">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1 text-xs">编码
                    <Input value={code} onChange={(event) => setCode(event.target.value)} className="w-40 bg-background" />
                  </label>
                  <label className="grid gap-1 text-xs">名称
                    <Input value={name} onChange={(event) => setName(event.target.value)} className="w-48 bg-background" />
                  </label>
                  <label className="grid gap-1 text-xs">价格（元）
                    <Input value={amount} onChange={(event) => setAmount(event.target.value)} className="w-24 bg-background" />
                  </label>
                  <label className="grid gap-1 text-xs">类型
                    <Select value={kind} onValueChange={(value) => setKind(value as SkuKind)}>
                      <SelectTrigger className="w-36 bg-background"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="qnq">qnq · 应用订单</SelectItem>
                          <SelectItem value="generic">generic · 仅收款</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </label>
                  <Button onClick={() => create.mutate()} disabled={create.isPending}>保存 SKU</Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid min-w-64 flex-1 gap-1 text-xs">绑定域名（逗号分隔）
                    <Input
                      value={hosts ?? (hostnames.data ?? []).join(", ")}
                      onChange={(event) => setHosts(event.target.value)}
                      placeholder="qnq.minocc.top"
                      className="bg-background"
                    />
                  </label>
                  <Button variant="outline" onClick={() => saveHosts.mutate()} disabled={saveHosts.isPending || !clientId}>保存域名</Button>
                </div>
              </div>
            ) : (
              <p className="px-4 text-sm text-muted-foreground">请先在左侧选择业务网站，再维护该租户的 SKU 和域名。</p>
            )}
            {rows.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>还没有 SKU</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>每个业务网站自己的价格和商品。</EmptyContent>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>编码</TableHead>
                    <TableHead>名称</TableHead>
                    <TableHead>价格</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.sku_id}>
                      <TableCell className="font-medium">{row.sku_code}</TableCell>
                      <TableCell>{row.name}</TableCell>
                      <TableCell>{money(row.amount_cents)}</TableCell>
                      <TableCell>{row.kind === "qnq" ? "应用订单" : "仅收款"}</TableCell>
                      <TableCell>
                        <Badge variant={row.active ? "success" : "secondary"}>{row.active ? "在售" : "停售"}</Badge>
                      </TableCell>
                      <TableCell>
                        <Button size="sm" variant="outline" onClick={() => toggle.mutate(row)}>
                          {row.active ? "停售" : "上架"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </QueryView>
    </ListLayout>
  );
}
