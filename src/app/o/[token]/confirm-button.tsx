"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { confirmOrder } from "./actions";

export function ConfirmButton({ token }: { token: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <button
        className="btn w-full py-3.5 text-base"
        disabled={pending}
        onClick={() =>
          start(async () => {
            try {
              const r = await confirmOrder(token);
              if ("error" in r) return setError(r.error);
              setError(null);
              router.refresh();
            } catch {
              setError("연결이 끊겨 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.");
            }
          })
        }
      >
        <CheckCircle2 className="h-5 w-5" />
        {pending ? "처리 중..." : "주문 확인했습니다"}
      </button>
      {error && (
        <p role="alert" className="rounded-lg bg-low-50 px-3 py-2.5 text-sm text-low-800">
          {error}
        </p>
      )}
      <p className="text-center text-xs text-brand-500">이 버튼을 눌러야 병원에 확인이 전달됩니다.</p>
    </div>
  );
}
