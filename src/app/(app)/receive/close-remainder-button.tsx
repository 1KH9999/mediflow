"use client";

import { useState, useTransition } from "react";
import { closeRemainder } from "./actions";

export function CloseRemainderButton({ orderId }: { orderId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <>
      <button
        type="button"
        className="btn-danger"
        disabled={pending}
        onClick={() => {
          if (!confirm("남은 수량은 더 받지 않고 발주를 끝낼까요? 거래처에는 자동으로 알리지 않습니다.")) return;
          start(async () => {
            try {
              setError((await closeRemainder(orderId)).error ?? "");
            } catch {
              setError("처리 결과를 확인하지 못했습니다. 새로고침해 주세요.");
            }
          });
        }}
      >
        {pending ? "처리 중..." : "남은 수량 종료"}
      </button>
      {error && <p role="alert" className="w-full text-sm text-low-700">{error}</p>}
    </>
  );
}
