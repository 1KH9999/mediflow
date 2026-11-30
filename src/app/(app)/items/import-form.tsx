"use client";

import { useActionState } from "react";
import { importItems, type FormState } from "./actions";

export function ImportForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(importItems, {});
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <a href="/items/template" className="btn-outline">
          엑셀 양식 내려받기
        </a>
        <input
          type="file"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="text-sm"
          required
        />
        <button className="btn" disabled={pending}>
          {pending ? "가져오는 중..." : "엑셀 가져오기"}
        </button>
      </div>
      {state.error && <p className="whitespace-pre-line text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="text-sm text-emerald-700">{state.message}</p>}
    </form>
  );
}
