"use client";

import { useActionState } from "react";
import { importItems, type FormState } from "./actions";

export function ImportForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(importItems, {});
  return (
    <form action={action} className="space-y-3">
      <p className="text-sm text-brand-600">
        .xlsx 파일 최대 900KB · 예시 행을 지우고 입력하세요. 같은 품목명·규격은 빈 칸까지 덮어쓰며 현재수량과 유효기간은 새 품목에만 반영됩니다.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <a href="/items/template" className="btn-outline">
          엑셀 양식 내려받기
        </a>
        <input
          type="file"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="min-w-0 max-w-full text-sm"
          aria-label="품목 엑셀 파일"
          onChange={({ currentTarget }) => {
            currentTarget.setCustomValidity((currentTarget.files?.[0]?.size ?? 0) > 900 * 1024 ? "900KB 이하의 파일을 선택하세요." : "");
            currentTarget.reportValidity();
          }}
          required
        />
        <button className="btn" disabled={pending}>
          {pending ? "가져오는 중..." : "엑셀 가져오기"}
        </button>
      </div>
      {state.error && <p role="alert" className="whitespace-pre-line text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="text-sm text-emerald-700">{state.message}</p>}
    </form>
  );
}
