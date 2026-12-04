import { LayoutGrid, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/navigation";

export function QnqShopTabs({ active }: { active: "orders" | "apps" }) {
  return (
    <div className="flex min-w-0 items-center gap-1" data-qnq-shop-tabs="">
      <Button
        type="button"
        size="sm"
        variant={active === "orders" ? "secondary" : "ghost"}
        aria-current={active === "orders" ? "page" : undefined}
        render={<Link to="/qnq" />}
      >
        <Ticket className="size-3.5" />
        应用订单
      </Button>
      <Button
        type="button"
        size="sm"
        variant={active === "apps" ? "secondary" : "ghost"}
        aria-current={active === "apps" ? "page" : undefined}
        render={<Link to="/qnq-apps" />}
      >
        <LayoutGrid className="size-3.5" />
        应用列表
      </Button>
    </div>
  );
}
