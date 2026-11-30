"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { confirmOrder } from "./actions";

export function ConfirmButton({ token }: { token: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="btn w-full py-3.5 text-base"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await confirmOrder(token);
          router.refresh();
        })
      }
    >
      <CheckCircle2 className="h-5 w-5" />
      {pending ? "처리 중..." : "주문 확인했습니다"}
    </button>
  );
}
