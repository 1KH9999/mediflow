"use client";

import { useMemo, useState, useTransition } from "react";
import { ItemForm, type Item, type SupplierOption } from "./item-form";
import { setItemActive } from "./actions";
import { StockAdjust, type StockLot } from "@/components/stock-adjust";

export function ItemList({ items, lots, suppliers, today, limit, initialFilter }: {
  items: Item[]; lots: StockLot[] | null; suppliers: SupplierOption[]; today: string; limit: string; initialFilter: string;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [pending, start] = useTransition();
  const supplierName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.company])), [suppliers]);

  const [filter, setFilter] = useState(initialFilter);
  const search = q.trim().toLowerCase();
  function matches(i: Item) {
    switch (filter) {
      case "low": return i.usable < i.safety_stock;
      case "expiry": return i.expired > 0 || (!!i.nearest_expiry && i.nearest_expiry <= limit);
      case "missing": return !i.supplier_id || !supplierName.has(i.supplier_id);
      case "ordered": return i.on_order > 0;
      default: return true;
    }
  }
  const filtered = items.filter(
    (i) =>
      (showInactive || i.active) &&
      matches(i) && (!search || `${i.name} ${i.manufacturer ?? ""} ${i.spec ?? ""} ${supplierName.get(i.supplier_id ?? "") ?? ""}`.toLowerCase().includes(search)),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" aria-label="품목 검색" className="input max-w-xs text-base" placeholder="품목·제조사·규격·거래처 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="재고 상태" className="input text-base sm:w-auto" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">모든 상태</option>
          <option value="low">안전재고 미만</option>
          <option value="expiry">만료·만료 임박</option>
          <option value="ordered">발주 중</option>
          <option value="missing">거래처 미지정·중지</option>
        </select>
        <span role="status" className="text-sm text-brand-600">{filtered.length}개</span>
        <label className="flex items-center gap-1 text-sm text-brand-600">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          사용 중지 품목 보기
        </label>
      </div>
      {filtered.length === 0 ? (
        <p className="text-sm text-brand-500">조건에 맞는 품목이 없습니다.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto overflow-y-hidden px-5">
          <table className="w-full md:min-w-[760px] max-md:block max-md:[&_tbody]:block max-md:[&_tr]:grid max-md:[&_tr]:grid-cols-2 max-md:[&_tr]:border-b max-md:[&_tr]:border-brand-200 max-md:[&_td]:min-w-0 max-md:[&_td]:break-all max-md:[&_td]:border-0 max-md:[&_td]:px-0 max-md:[&_td]:py-2">
            <thead className="max-md:hidden">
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
                    <td colSpan={7} className="td col-span-2 bg-brand-50">
                      <ItemForm item={i} suppliers={suppliers} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={i.id} className={i.active ? "" : "opacity-50"}>
                    <td className="td col-span-2">
                      <div className="font-medium">
                        {i.name} <span className="font-normal text-brand-500">{i.spec}</span>
                      </div>
                      <div className="text-xs text-brand-500">{i.manufacturer}</div>
                    </td>
                    <td className={`td col-span-2 font-semibold ${i.usable < i.safety_stock ? "text-red-600" : ""}`}>
                      <span className="md:hidden">사용 가능 </span>{i.usable} {i.unit}
                      {i.expired > 0 && <div className="text-xs font-normal text-red-600">만료 {i.expired}</div>}
                      {i.on_order > 0 && <div className="text-xs font-normal text-blue-600">발주 중 {i.on_order}</div>}
                    </td>
                    <td className="td"><span className="md:hidden">안전재고 </span>{i.safety_stock}</td>
                    <td className="td"><span className="md:hidden">발주수량 </span>{i.reorder_qty}</td>
                    <td className="td">
                      <span className="block text-xs text-brand-500 md:hidden">거래처</span>
                      {i.supplier_id ? supplierName.get(i.supplier_id) ?? "사용 중지" : <span className="text-low-700">미지정</span>}
                    </td>
                    <td className="td">
                      <span className="block text-xs text-brand-500 md:hidden">가장 빠른 유효기간</span>
                      {i.nearest_expiry ?? "-"}
                      {i.nearest_expiry && i.nearest_expiry <= limit && (
                        <div className="text-xs text-low-700">{i.nearest_expiry < today ? "만료" : i.nearest_expiry === today ? "오늘까지" : "만료 임박"}</div>
                      )}
                    </td>
                    <td className="td col-span-2 whitespace-nowrap text-right">
                      {lots && i.active && <StockAdjust item={i} lots={lots.filter((l) => l.item_id === i.id)} />}{" "}
                      <button className="min-h-11 px-2 text-sm underline" onClick={() => setEditing(i.id)}>
                        수정
                      </button>{" "}
                      <button
                        className="ml-2 min-h-11 text-sm text-brand-500 underline"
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
