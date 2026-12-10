"use client";

import { useMemo, useState, useTransition } from "react";
import { ItemForm, type Item, type SupplierOption } from "./item-form";
import { setItemActive } from "./actions";

export function ItemList({ items, suppliers }: { items: Item[]; suppliers: SupplierOption[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [pending, start] = useTransition();
  const supplierName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.company])), [suppliers]);

  const filtered = items.filter(
    (i) =>
      (showInactive || i.active) &&
      (!q || `${i.name} ${i.manufacturer ?? ""} ${i.spec ?? ""}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" placeholder="품목 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-1 text-sm text-brand-600">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          사용 중지 품목 보기
        </label>
      </div>
      {filtered.length === 0 ? (
        <p className="text-sm text-brand-500">품목이 없습니다.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[760px]">
            <thead>
              <tr>
                <th className="th">품목</th>
                <th className="th">사용 가능</th>
                <th className="th">안전재고</th>
                <th className="th">발주수량</th>
                <th className="th">거래처</th>
                <th className="th">가장 빠른 유효기간</th>
                <th className="th"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) =>
                editing === i.id ? (
                  <tr key={i.id}>
                    <td colSpan={7} className="td bg-brand-50">
                      <ItemForm item={i} suppliers={suppliers} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={i.id} className={i.active ? "" : "opacity-50"}>
                    <td className="td">
                      <div className="font-medium">
                        {i.name} <span className="font-normal text-brand-500">{i.spec}</span>
                      </div>
                      <div className="text-xs text-brand-500">{i.manufacturer}</div>
                    </td>
                    <td className={`td font-semibold ${i.usable < i.safety_stock ? "text-red-600" : ""}`}>
                      {i.usable} {i.unit}
                      {i.expired > 0 && <div className="text-xs font-normal text-red-600">만료 {i.expired}</div>}
                      {i.on_order > 0 && <div className="text-xs font-normal text-blue-600">발주 중 {i.on_order}</div>}
                    </td>
                    <td className="td">{i.safety_stock}</td>
                    <td className="td">{i.reorder_qty}</td>
                    <td className="td">
                      {i.supplier_id ? supplierName.get(i.supplier_id) : <span className="text-low-700">미지정</span>}
                    </td>
                    <td className="td">{i.nearest_expiry ?? "-"}</td>
                    <td className="td whitespace-nowrap text-right">
                      <button className="text-sm underline" onClick={() => setEditing(i.id)}>
                        수정
                      </button>{" "}
                      <button
                        className="ml-2 text-sm text-brand-500 underline"
                        disabled={pending}
                        onClick={() => start(() => setItemActive(i.id, !i.active))}
                      >
                        {i.active ? "사용중지" : "다시사용"}
                      </button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
