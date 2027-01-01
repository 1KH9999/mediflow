"use client";

import { useActionState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { createClinic, type OnboardingState } from "./actions";

export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(createClinic, {});
  return (
    <AuthShell>
      <p className="mb-1 text-xs font-semibold text-brand-600">마지막 단계</p>
      <h1 className="text-2xl font-bold tracking-tight">병원 정보 등록</h1>
      <p className="mt-1 mb-6 text-sm text-brand-500">주문 메시지에 병원명과 연락처가 함께 전달됩니다.</p>
      <form action={action} className="space-y-4">
        <div>
          <label className="label" htmlFor="name">
            병원명 <span className="text-red-500">*</span>
          </label>
          <input id="name" name="name" defaultValue={state.values?.name} required className="input py-2.5" placeholder="예: 강남OO피부과의원" />
        </div>
        <div>
          <label className="label" htmlFor="business_no">
            사업자등록번호
          </label>
          <input id="business_no" name="business_no" defaultValue={state.values?.business_no} className="input py-2.5" placeholder="000-00-00000" />
        </div>
        <div>
          <label className="label" htmlFor="phone">
            병원 연락처 (거래처가 회신할 번호)
          </label>
          <input id="phone" name="phone" defaultValue={state.values?.phone} className="input py-2.5" placeholder="02-000-0000" />
        </div>
        <div>
          <label className="label" htmlFor="display_name">
            담당자 이름
          </label>
          <input id="display_name" name="display_name" defaultValue={state.values?.display_name} className="input py-2.5" placeholder="예: 김실장" />
        </div>
        {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
        <button className="btn w-full py-2.5" disabled={pending}>
          {pending ? "등록 중..." : "시작하기"}
        </button>
      </form>
    </AuthShell>
  );
}
