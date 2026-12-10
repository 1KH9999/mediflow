"use client";

import { useActionState, useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { signIn, signUp, type AuthState } from "./actions";

export default function LoginPage() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [inState, inAction, inPending] = useActionState<AuthState, FormData>(signIn, {});
  const [upState, upAction, upPending] = useActionState<AuthState, FormData>(signUp, {});
  const state = mode === "in" ? inState : upState;
  const pending = mode === "in" ? inPending : upPending;

  return (
    <AuthShell>
      <h1 className="text-2xl font-bold tracking-tight">{mode === "in" ? "로그인" : "병원 계정 만들기"}</h1>
      <p className="mt-1 mb-6 text-sm text-brand-500">
        {mode === "in" ? "병원 계정으로 로그인하세요." : "병원당 하나의 계정으로 시작합니다."}
      </p>
      <form action={mode === "in" ? inAction : upAction} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">
            이메일
          </label>
          <input id="email" name="email" type="email" required className="input py-2.5" autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">
            비밀번호
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={mode === "up" ? 8 : undefined}
            className="input py-2.5"
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            placeholder={mode === "up" ? "8자 이상" : undefined}
          />
        </div>
        {state.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
        {state.message && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{state.message}</p>}
        <button className="btn w-full py-2.5" disabled={pending}>
          {mode === "in" ? "로그인" : "가입하기"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-brand-500">
        {mode === "in" ? "처음이신가요? " : "이미 계정이 있나요? "}
        <button type="button" className="link" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "병원 계정 만들기" : "로그인"}
        </button>
      </p>
    </AuthShell>
  );
}
