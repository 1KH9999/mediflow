"use client";

import { startTransition, useActionState, useEffect, useId, useRef } from "react";
import { PREFERRED_LABEL } from "@/lib/delivery/channels";
import { saveSupplier, type FormState } from "./actions";

export type Supplier = {
  id: string;
  company: string;
  rep_name: string | null;
  phone: string | null;
  email: string | null;
  preferred_channel: string;
  memo: string | null;
  active: boolean;
};

export function SupplierForm({ supplier, onDone }: { supplier?: Supplier; onDone?: () => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSupplier, {});
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) {
      if (!supplier) formRef.current?.reset();
      onDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.ok]);

  return (
    <form
      ref={formRef}
      // action 속성 대신 직접 제출해, 오류가 나도 입력한 값이 지워지지 않게 한다.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="grid gap-3 sm:grid-cols-3 sm:items-end"
    >
      {supplier && <input type="hidden" name="id" value={supplier.id} />}
      <div>
        <label className="label" htmlFor={`${uid}-company`}>회사명 *</label>
        <input id={`${uid}-company`} name="company" defaultValue={supplier?.company} required className="input" placeholder="예: OO메디칼" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-rep`}>담당자</label>
        <input id={`${uid}-rep`} name="rep_name" defaultValue={supplier?.rep_name ?? ""} className="input" placeholder="예: 홍길동 과장" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-phone`}>휴대폰 (알림톡 수신)</label>
        <input id={`${uid}-phone`} name="phone" type="tel" defaultValue={supplier?.phone ?? ""} className="input" placeholder="010-0000-0000" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-email`}>이메일</label>
        <input id={`${uid}-email`} name="email" type="email" maxLength={254} defaultValue={supplier?.email ?? ""} className="input" placeholder="order@example.com" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-channel`}>선호 발송 방식</label>
        <select id={`${uid}-channel`} name="preferred_channel" defaultValue={supplier?.preferred_channel ?? "alimtalk"} className="input">
          {Object.entries(PREFERRED_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-memo`}>메모 (거래처에 보이지 않음)</label>
        <input id={`${uid}-memo`} name="memo" defaultValue={supplier?.memo ?? ""} className="input" />
      </div>
      <p className="text-xs text-brand-500 sm:col-span-2">휴대폰과 이메일 중 하나는 꼭 입력하고, 선호 방식에 맞는 연락처를 등록하세요.</p>
      <div className="flex gap-2">
        <button className="btn flex-1" disabled={pending}>
          {supplier ? "저장" : "추가"}
        </button>
        {supplier && onDone && (
          <button type="button" className="btn-outline" onClick={onDone}>
            취소
          </button>
        )}
      </div>
      {state.error && <p role="alert" className="text-sm text-red-600 sm:col-span-3">{state.error}</p>}
    </form>
  );
}
