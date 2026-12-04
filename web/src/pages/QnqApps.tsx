import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ListLayout, ListToolbarPart } from "@/components/list-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { QnqShopTabs } from "@/components/qnq-shop-tabs";
import { ApiError } from "@/api/client";
import {
  createCatalogApp,
  listCatalogApps,
  updateCatalogAppIpa,
  type CatalogApp,
} from "@/api/qnq-catalog";

function formatBytes(size: number): string {
  if (!size) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function QnqApps() {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["qnq-catalog-apps"],
    queryFn: ({ signal }) => listCatalogApps(null, signal),
  });
  const create = useMutation({
    mutationFn: (input: { id: string; appName: string; subtitle?: string; file: File }) =>
      createCatalogApp(null, input),
    onSuccess: (app) => {
      setError("");
      setMessage(`已加入精选：${app.name} ${app.version}`);
      void queryClient.invalidateQueries({ queryKey: ["qnq-catalog-apps"] });
    },
    onError: (err) => {
      setMessage("");
      setError(err instanceof ApiError ? err.message : String(err));
    },
  });
  const update = useMutation({
    mutationFn: (input: { id: string; file: File }) => updateCatalogAppIpa(null, input.id, input.file),
    onSuccess: (app) => {
      setError("");
      setMessage(`已更新 ${app.name} → ${app.version}`);
      void queryClient.invalidateQueries({ queryKey: ["qnq-catalog-apps"] });
    },
    onError: (err) => {
      setMessage("");
      setError(err instanceof ApiError ? err.message : String(err));
    },
  });

  return (
    <ListLayout className="w-full" data-business-list="qnq-apps">
      <ListToolbarPart area="leading">
        <div className="flex min-w-0 items-center gap-2">
          <QnqShopTabs active="apps" />
          {query.data ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              精选 {query.data.length} 个
            </span>
          ) : null}
        </div>
      </ListToolbarPart>
      <ListToolbarPart>
        <CreateAppDialog
          pending={create.isPending}
          onCreate={(input) => create.mutate(input)}
        />
      </ListToolbarPart>
      <div className="flex min-w-0 flex-col gap-3 p-4">
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <QueryView query={query}>
          {(rows) =>
            rows.length ? (
              <div className="overflow-hidden rounded-lg border bg-card">
                <Table containerLabel="应用列表" data-business-table="qnq-apps" className="min-w-[880px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>应用</TableHead>
                      <TableHead>id</TableHead>
                      <TableHead>版本</TableHead>
                      <TableHead>Bundle ID</TableHead>
                      <TableHead>大小</TableHead>
                      <TableHead>更新时间</TableHead>
                      <TableHead className="w-0"> </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-2">
                            {row.icon ? (
                              <img src={row.icon} alt="" className="size-8 rounded-md border bg-muted object-cover" />
                            ) : (
                              <span className="size-8 rounded-md border bg-muted" />
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium">{row.name}</div>
                              <div className="truncate text-xs text-muted-foreground">{row.subtitle || "—"}</div>
                            </div>
                            {row.enabled ? null : <Badge variant="secondary">停用</Badge>}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-[13px]">{row.id}</TableCell>
                        <TableCell className="tabular-nums">{row.version || "—"}</TableCell>
                        <TableCell className="font-mono text-[12px]">{row.bundleId || "—"}</TableCell>
                        <TableCell className="tabular-nums">{formatBytes(row.size)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{row.updatedAt || "—"}</TableCell>
                        <TableCell>
                          <UpdateIpaDialog
                            app={row}
                            pending={update.isPending}
                            onUpdate={(file) => update.mutate({ id: row.id, file })}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>还没有精选应用</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  这里只列出全能签「精选应用」catalog.json，不会混入「我的签名」用户上传。
                </EmptyContent>
              </Empty>
            )
          }
        </QueryView>
      </div>
    </ListLayout>
  );
}

function CreateAppDialog({
  pending,
  onCreate,
}: {
  pending: boolean;
  onCreate: (input: { id: string; appName: string; subtitle?: string; file: File }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  const [appName, setAppName] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen} presentation="dialog">
      <Button type="button" size="sm" onClick={() => setOpen(true)}>新增应用</Button>
      <DialogContent kind="compact">
        <DialogHeader>
          <DialogTitle>新增精选应用</DialogTitle>
          <DialogDescription>
            写入全能签 catalog.json 与 catalog IPA。不会进入「我的签名」。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="gap-3">
          <Input value={id} onChange={(event) => setId(event.target.value)} placeholder="id，如 nestvane" />
          <Input value={appName} onChange={(event) => setAppName(event.target.value)} placeholder="应用名称" />
          <Input value={subtitle} onChange={(event) => setSubtitle(event.target.value)} placeholder="副标题（可选）" />
          <Input
            type="file"
            accept=".ipa,application/octet-stream"
            aria-label="选择 IPA"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            type="button"
            disabled={pending || !id.trim() || !appName.trim() || !file}
            onClick={() => {
              if (!file) return;
              onCreate({ id: id.trim(), appName: appName.trim(), subtitle: subtitle.trim() || undefined, file });
              setOpen(false);
              setId("");
              setAppName("");
              setSubtitle("");
              setFile(null);
            }}
          >
            创建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UpdateIpaDialog({
  app,
  pending,
  onUpdate,
}: {
  app: CatalogApp;
  pending: boolean;
  onUpdate: (file: File) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen} presentation="dialog">
      <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
        更新版本
      </Button>
      <DialogContent kind="compact">
        <DialogHeader>
          <DialogTitle>更新 {app.name}</DialogTitle>
          <DialogDescription>
            当前 {app.version || "无版本"}。上传新 IPA 只改精选 catalog，不改用户上传。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="gap-3">
          <Input
            type="file"
            accept=".ipa,application/octet-stream"
            aria-label="选择新 IPA"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            type="button"
            disabled={pending || !file}
            onClick={() => {
              if (!file) return;
              onUpdate(file);
              setOpen(false);
              setFile(null);
            }}
          >
            更新
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
