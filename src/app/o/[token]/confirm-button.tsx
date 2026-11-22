"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { confirmOrder } from "./actions";

export function ConfirmButton({ token }: { token: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="btn w-full py-3 text-base"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await confirmOrder(token);
          router.refresh();
        })
      }
    >
      주문 확인했습니다
    </button>
  );
}
