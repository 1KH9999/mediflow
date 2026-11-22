"use client";

import { useActionState, useEffect, useRef } from "react";
import { saveSupplier, type FormState } from "./actions";

export type Supplier = {
  id: string;
  company: string;
  rep_name: string | null;
  phone: string;
  memo: string | null;
  active: boolean;
};

export function SupplierForm({ supplier, onDone }: { supplier?: Supplier; onDone?: () => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSupplier, {});
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) {
      if (!supplier) formRef.current?.reset();
      onDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.ok]);

  return (
    <form ref={formRef} action={action} className="grid gap-3 sm:grid-cols-5 sm:items-end">
      {supplier && <input type="hidden" name="id" value={supplier.id} />}
      <div>
        <label className="label">회사명 *</label>
        <input name="company" defaultValue={supplier?.company} required className="input" placeholder="예: OO메디칼" />
      </div>
      <div>
        <label className="label">영업사원</label>
        <input name="rep_name" defaultValue={supplier?.rep_name ?? ""} className="input" placeholder="예: 홍길동 과장" />
      </div>
      <div>
        <label className="label">휴대폰 (카톡 수신) *</label>
        <input name="phone" defaultValue={supplier?.phone} required className="input" placeholder="010-0000-0000" />
      </div>
      <div>
        <label className="label">메모</label>
        <input name="memo" defaultValue={supplier?.memo ?? ""} className="input" />
      </div>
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
      {state.error && <p className="text-sm text-red-600 sm:col-span-5">{state.error}</p>}
    </form>
  );
}
