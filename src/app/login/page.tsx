"use client";

import { useActionState, useState } from "react";
import { signIn, signUp, type AuthState } from "./actions";

export default function LoginPage() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [inState, inAction, inPending] = useActionState<AuthState, FormData>(signIn, {});
  const [upState, upAction, upPending] = useActionState<AuthState, FormData>(signUp, {});
  const state = mode === "in" ? inState : upState;
  const pending = mode === "in" ? inPending : upPending;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-2xl font-bold">아이솔</h1>
        <p className="mb-6 text-sm text-zinc-500">미용병원 의료기기 재고·발주 관리</p>
        <form action={mode === "in" ? inAction : upAction} className="card space-y-4">
          <div>
            <label className="label" htmlFor="email">이메일</label>
            <input id="email" name="email" type="email" required className="input" autoComplete="email" />
          </div>
          <div>
            <label className="label" htmlFor="password">비밀번호</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              className="input"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
            />
          </div>
          {state.error && <p className="text-sm text-red-600">{state.error}</p>}
          {state.message && <p className="text-sm text-emerald-700">{state.message}</p>}
          <button className="btn w-full" disabled={pending}>
            {mode === "in" ? "로그인" : "가입하기"}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-zinc-500">
          {mode === "in" ? "처음이신가요? " : "이미 계정이 있나요? "}
          <button
            type="button"
            className="font-medium text-zinc-900 underline"
            onClick={() => setMode(mode === "in" ? "up" : "in")}
          >
            {mode === "in" ? "병원 계정 만들기" : "로그인"}
          </button>
        </p>
      </div>
    </main>
  );
}
