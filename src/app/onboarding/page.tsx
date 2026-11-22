"use client";

import { useActionState } from "react";
import { createClinic } from "./actions";

export default function OnboardingPage() {
  const [state, action, pending] = useActionState(createClinic, {});
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form action={action} className="card w-full max-w-md space-y-4">
        <div>
          <h1 className="text-xl font-bold">병원 정보 등록</h1>
          <p className="text-sm text-zinc-500">
            주문 메시지에 병원명과 연락처가 함께 전달됩니다.
          </p>
        </div>
        <div>
          <label className="label" htmlFor="name">병원명 *</label>
          <input id="name" name="name" required className="input" placeholder="예: 아이솔피부과의원" />
        </div>
        <div>
          <label className="label" htmlFor="business_no">사업자등록번호</label>
          <input id="business_no" name="business_no" className="input" placeholder="000-00-00000" />
        </div>
        <div>
          <label className="label" htmlFor="phone">병원 연락처 (알림 받을 번호)</label>
          <input id="phone" name="phone" className="input" placeholder="010-0000-0000" />
        </div>
        <div>
          <label className="label" htmlFor="display_name">담당자 이름</label>
          <input id="display_name" name="display_name" className="input" placeholder="예: 김실장" />
        </div>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button className="btn w-full" disabled={pending}>시작하기</button>
      </form>
    </main>
  );
}
