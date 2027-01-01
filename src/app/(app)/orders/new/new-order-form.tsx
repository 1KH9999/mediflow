"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { createDrafts } from "../actions";

export type OrderItem = {
  id: string;
  name: string;
  spec: string | null;
  manufacturer: string | null;
  unit: string;
  usable: number;
  on_order: number;
  safety_stock: number;
  reorder_qty: number;
  supplier_id: string | null;
};

export function NewOrderForm({
  items,
  suppliers,
  drafted,
  initial,
}: {
  items: OrderItem[];
  suppliers: { id: string; company: string }[];
  /** 승인 대기 발주안에 이미 담긴 수량 */
  drafted: Record<string, number>;
  initial?: string;
}) {
  const company = new Map(suppliers.map((s) => [s.id, s.company]));
  const orderable = (i: OrderItem) => !!i.supplier_id && company.has(i.supplier_id);
  const suggested = (i: OrderItem) => String(drafted[i.id] ?? i.reorder_qty);

  const [picked, setPicked] = useState<Record<string, string>>(() => {
    const first = items.find((i) => i.id === initial);
    return first && orderable(first) ? { [first.id]: suggested(first) } : {};
  });
  const [q, setQ] = useState(() => items.find((i) => i.id === initial)?.name ?? "");
  const [supplier, setSupplier] = useState("");
  const [view, setView] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const search = q.trim().toLowerCase();
  const visible = items.filter(
    (i) =>
      (!supplier || i.supplier_id === supplier) &&
      (view !== "low" || i.usable < i.safety_stock) &&
      (view !== "picked" || i.id in picked) &&
      (!search || `${i.name} ${i.spec ?? ""} ${i.manufacturer ?? ""} ${company.get(i.supplier_id ?? "") ?? ""}`.toLowerCase().includes(search)),
  );
  const chosen = items.filter((i) => i.id in picked);
  const groups = new Set(chosen.map((i) => i.supplier_id)).size;

  const toggle = (i: OrderItem) =>
    setPicked((p) => {
      if (!(i.id in p)) return { ...p, [i.id]: suggested(i) };
      const rest = { ...p };
      delete rest[i.id];
      return rest;
    });

  function submit() {
    const bad = chosen.find((i) => !/^\d+$/.test(picked[i.id]) || Number(picked[i.id]) < 1 || Number(picked[i.id]) > 1000000);
    if (bad) {
      setQ(bad.name);
      setSupplier("");
      setView("");
      setError(`${bad.name}의 발주 수량을 1 이상의 정수로 입력하세요.`);
      return;
    }
    setError("");
    start(async () => {
      try {
        const r = await createDrafts(chosen.map((i) => ({ item_id: i.id, quantity: Number(picked[i.id]) })));
        if (r?.error) setError(r.error);
      } catch {
        setError("발주안을 만들지 못했습니다. 연결을 확인하고 다시 눌러 주세요. 수량이 두 번 더해지지 않습니다.");
      }
    });
  }

  if (!items.length)
    return <p className="card text-sm text-brand-600">등록된 품목이 없습니다. <Link href="/items" className="link">품목을 먼저 등록</Link>해 주세요.</p>;

  return (
    <fieldset disabled={pending} className="min-w-0 space-y-4 pb-32">
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" aria-label="품목 검색" className="input text-base sm:max-w-xs" placeholder="품목·규격·제조사 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="거래처" className="input text-base sm:w-auto" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
          <option value="">모든 거래처</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company}</option>)}
        </select>
        <select aria-label="보기" className="input text-base sm:w-auto" value={view} onChange={(e) => setView(e.target.value)}>
          <option value="">모든 품목</option>
          <option value="low">안전재고 미만</option>
          <option value="picked">고른 품목</option>
        </select>
        <span role="status" className="text-sm text-brand-600">{visible.length}개</span>
      </div>

      {!visible.length ? (
        <p className="card text-sm text-brand-500">조건에 맞는 품목이 없습니다.</p>
      ) : (
        <ul className="rounded-2xl bg-white py-1">
          {visible.map((i, idx) => {
            const on = i.id in picked;
            const low = i.usable < i.safety_stock;
            const moving = i.on_order - (drafted[i.id] ?? 0);
            return (
              <li key={i.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 ${idx ? "border-t border-brand-100" : ""} ${on ? "bg-measure-50/60" : ""}`}>
                <div className="min-w-0 flex-[1_1_220px]">
                  <div className="text-[15px] font-semibold break-words">{i.name} <span className="font-normal text-brand-500">{i.spec}</span></div>
                  <div className="text-[13px] text-brand-500">
                    <span className={low ? "font-semibold text-low-700" : ""}>사용 가능 {i.usable}{i.unit}</span>
                    {i.safety_stock > 0 && `, 안전재고 ${i.safety_stock}`}
                    {orderable(i) && `, ${company.get(i.supplier_id!)}`}
                  </div>
                  {drafted[i.id] !== undefined && <div className="text-[13px] text-low-700">승인 대기 발주안에 {drafted[i.id]}{i.unit} 있음. 담으면 이 수량으로 바뀝니다.</div>}
                  {moving > 0 && <div className="text-[13px] text-measure-700">이미 발주한 {moving}{i.unit} 진행 중</div>}
                </div>
                {orderable(i) ? (
                  <div className="ml-auto flex items-center gap-2">
                    {on && (
                      <label className="flex items-center gap-1.5 text-sm text-brand-600">
                        <input
                          type="number" min={1} step={1} inputMode="numeric" aria-label={`${i.name} 발주 수량`}
                          className="input min-h-11 w-24 text-right text-base"
                          value={picked[i.id]}
                          onChange={(e) => setPicked({ ...picked, [i.id]: e.target.value })}
                        />
                        {i.unit}
                      </label>
                    )}
                    <button type="button" className="btn-outline" aria-pressed={on} aria-label={`${i.name} ${on ? "빼기" : "담기"}`} onClick={() => toggle(i)}>
                      {on ? "빼기" : "담기"}
                    </button>
                  </div>
                ) : (
                  <Link href="/items/standards" className="ml-auto text-sm text-low-700 underline underline-offset-2">거래처를 먼저 지정하세요</Link>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-brand-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <span role="status" className="text-sm text-brand-600">
            {chosen.length ? `품목 ${chosen.length}개, 거래처 ${groups}곳` : "발주할 품목을 담아 주세요."}
          </span>
          <button type="button" className="btn" disabled={pending || !chosen.length} onClick={submit}>
            {pending ? "만드는 중..." : "발주안 만들기"}
          </button>
          {error && <p role="alert" className="w-full text-sm text-low-700">{error}</p>}
        </div>
      </div>
    </fieldset>
  );
}
