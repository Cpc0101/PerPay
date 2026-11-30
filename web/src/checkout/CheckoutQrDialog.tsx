import type { RefObject } from "react";
import { X } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";

export default function CheckoutQrDialog({
  open,
  onOpenChange,
  qrSource,
  formattedAmount,
  amountIntegerDigits,
  onImageError,
  finalFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qrSource: string;
  formattedAmount: string;
  amountIntegerDigits: number;
  onImageError: () => void;
  finalFocus?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="checkout-qr-dialog"
        showCloseButton={false}
        finalFocus={finalFocus}
      >
        <DialogHeader className="checkout-qr-header">
          <DialogTitle>付款二维码</DialogTitle>
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" aria-label="关闭二维码" />}
          >
            <X aria-hidden="true" />
          </DialogClose>
        </DialogHeader>
        <div className="checkout-qr-body">
          <div className="checkout-qr-stage" data-qr-dialog-body>
            <img
              src={qrSource}
              width={640}
              height={640}
              fetchPriority="low"
              className="rounded-lg bg-white"
              alt="放大的支付宝付款二维码"
              data-qr-dialog-image
              onError={onImageError}
            />
          </div>
          <div className="checkout-qr-information">
            <p
              className="checkout-qr-amount text-center text-2xl font-semibold tracking-tight whitespace-nowrap tabular-nums"
              data-checkout-money-digits={amountIntegerDigits}
            >
              {formattedAmount}
            </p>
            <DialogDescription>
              支付宝无法锁定金额，金额栏通常为空且可改。请按此金额填写，付错不会自动确认。
            </DialogDescription>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
