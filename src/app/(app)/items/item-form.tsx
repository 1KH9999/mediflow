"use client";

import { useActionState, useEffect, useRef } from "react";
import { saveItem, type FormState } from "./actions";

export type Item = {
  id: string;
  name: string;
  manufacturer: string | null;
  spec: string | null;
  unit: string;
  safety_stock: number;
  reorder_qty: number;
  supplier_id: string | null;
  memo: string | null;
  active: boolean;
  on_hand: number;
  usable: number;
  expired: number;
  on_order: number;
  nearest_expiry: string | null;
};

export type SupplierOption = { id: string; company: string; rep_name: string | null };

export function ItemForm({
  item,
  suppliers,
  onDone,
}: {
  item?: Item;
  suppliers: SupplierOption[];
  onDone?: () => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveItem, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) {
      if (!item) ref.current?.reset();
      onDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.ok]);

  return (
    <form ref={ref} action={action} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className="col-span-2">
        <label className="label">품목명 *</label>
        <input name="name" defaultValue={item?.name} required className="input" placeholder="예: 리쥬란 힐러" />
      </div>
      <div>
        <label className="label">제조사</label>
        <input name="manufacturer" defaultValue={item?.manufacturer ?? ""} className="input" />
      </div>
      <div>
        <label className="label">규격</label>
        <input name="spec" defaultValue={item?.spec ?? ""} className="input" placeholder="예: 2cc" />
      </div>
      <div>
        <label className="label">단위</label>
        <input name="unit" defaultValue={item?.unit ?? "개"} className="input" placeholder="시린지, 박스..." />
      </div>
      <div>
        <label className="label">안전재고 (이 수량 미만이면 발주)</label>
        <input name="safety_stock" type="number" min={0} defaultValue={item?.safety_stock ?? 0} className="input" />
      </div>
      <div>
        <label className="label">기본 발주수량</label>
        <input name="reorder_qty" type="number" min={1} defaultValue={item?.reorder_qty ?? 1} className="input" />
      </div>
      <div>
        <label className="label">거래처</label>
        <select name="supplier_id" defaultValue={item?.supplier_id ?? ""} className="input">
          <option value="">(지정 안 함)</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.company}
              {s.rep_name ? ` · ${s.rep_name}` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="col-span-2 sm:col-span-3">
        <label className="label">메모</label>
        <input name="memo" defaultValue={item?.memo ?? ""} className="input" />
      </div>
      <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
        <button className="btn flex-1" disabled={pending}>
          {item ? "저장" : "추가"}
        </button>
        {item && onDone && (
          <button type="button" className="btn-outline" onClick={onDone}>
            취소
          </button>
        )}
      </div>
      {state.error && <p className="col-span-2 text-sm text-red-600 sm:col-span-4">{state.error}</p>}
    </form>
  );
}
