"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fillStandards, type StandardLine } from "../actions";
import { generateDrafts } from "../../orders/actions";

export type StandardItem = {
  id: string;
  name: string;
  spec: string | null;
  unit: string;
  usable: number;
  safety_stock: number;
  reorder_qty: number;
  supplier_id: string | null;
};
type Values = { safety: string; reorder: string; supplier: string };
const EMPTY: Values = { safety: "", reorder: "", supplier: "" };

export function StandardsForm({ items, suppliers }: { items: StandardItem[]; suppliers: { id: string; company: string }[] }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, Values>>({});
  const [bulk, setBulk] = useState<Values>(EMPTY);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ count: number; low: number } | null>(null);
  const [pending, start] = useTransition();

  const of = (id: string) => values[id] ?? EMPTY;
  const set = (id: string, patch: Partial<Values>) => setValues((v) => ({ ...v, [id]: { ...(v[id] ?? EMPTY), ...patch } }));
  const search = q.trim().toLowerCase();
  const visible = items.filter((i) => !search || `${i.name} ${i.spec ?? ""}`.toLowerCase().includes(search));
  const filled = items.filter((i) => Object.values(of(i.id)).some((v) => v.trim()));

  // 이미 적은 칸과 원래 값이 있는 칸은 덮어쓰지 않는다.
  function applyBulk() {
    setValues((v) => {
      const next = { ...v };
      for (const i of visible) {
        const cur = next[i.id] ?? EMPTY;
        next[i.id] = {
          safety: cur.safety || (i.safety_stock === 0 ? bulk.safety : ""),
          reorder: cur.reorder || (i.reorder_qty === 1 ? bulk.reorder : ""),
          supplier: cur.supplier || (i.supplier_id ? "" : bulk.supplier),
        };
      }
      return next;
    });
  }

  function submit() {
    const lines: StandardLine[] = [];
    let low = 0;
    for (const i of filled) {
      const v = of(i.id);
      const wrong = (s: string, min: number) => !!s.trim() && (!/^\d+$/.test(s.trim()) || Number(s) < min || Number(s) > 1000000);
      if (wrong(v.safety, 0) || wrong(v.reorder, 1)) {
        setQ(i.name);
        setError(`${i.name}: 안전재고는 0 이상, 발주수량은 1 이상의 정수로 입력하세요.`);
        return;
      }
      lines.push({
        item_id: i.id,
        ...(v.safety.trim() && { safety_stock: Number(v.safety) }),
        ...(v.reorder.trim() && { reorder_qty: Number(v.reorder) }),
        ...(v.supplier && { supplier_id: v.supplier }),
      });
      const safety = v.safety.trim() ? Number(v.safety) : i.safety_stock;
      if (i.usable < safety && (v.supplier || i.supplier_id)) low++;
    }
    setError("");
    start(async () => {
      try {
        const r = await fillStandards(lines);
        if ("error" in r) return setError(r.error);
        setSaved({ count: r.count, low });
        setValues({});
        setBulk(EMPTY);
        setQ("");
        router.refresh();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch {
        setError("저장하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.");
      }
    });
  }

  return (
    <div className="space-y-4">
      {saved && (
        <section role="status" className="card space-y-3">
          <p className="font-semibold">품목 {saved.count}개의 기준을 저장했습니다.</p>
          {saved.low > 0 && (
            <>
              <p className="text-sm text-brand-600">이 중 {saved.low}개는 지금 안전재고보다 적습니다. 발주안을 만들어도 승인하기 전에는 거래처에 보내지 않습니다.</p>
              <form action={generateDrafts}><button className="btn">부족한 품목 발주안 만들기</button></form>
              <Link href="/orders" className="link text-sm">발주 목록 보기</Link>
            </>
          )}
        </section>
      )}
      {!items.length ? (
        <p className="card text-sm text-brand-600">모든 품목에 안전재고와 거래처가 있습니다. <Link href="/items" className="link">품목으로 돌아가기</Link></p>
      ) : (
        <fieldset disabled={pending} className="min-w-0 space-y-4 pb-32">
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">같은 값 한꺼번에 넣기</h2>
            <p className="text-sm text-brand-600">아래에 보이는 품목의 빈칸에만 들어갑니다. 저장하기 전에 품목마다 고칠 수 있습니다.</p>
            <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
              <Field label="안전재고" value={bulk.safety} onChange={(safety) => setBulk({ ...bulk, safety })} />
              <Field label="발주수량" value={bulk.reorder} onChange={(reorder) => setBulk({ ...bulk, reorder })} />
              <Supplier suppliers={suppliers} value={bulk.supplier} empty="선택 안 함" onChange={(supplier) => setBulk({ ...bulk, supplier })} />
              <button type="button" className="btn-outline" disabled={!bulk.safety && !bulk.reorder && !bulk.supplier} onClick={applyBulk}>빈칸에 넣기</button>
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <input type="search" aria-label="품목 검색" className="input text-base sm:max-w-xs" placeholder="품목·규격 검색" value={q} onChange={(e) => setQ(e.target.value)} />
            <span role="status" className="text-sm text-brand-600">{visible.length}개</span>
          </div>
          <ul className="rounded-2xl bg-white py-1">
            {visible.map((i, idx) => {
              const v = of(i.id);
              return (
                <li key={i.id} className={`grid grid-cols-2 items-end gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1.6fr)_7rem_7rem_minmax(0,1fr)] sm:px-6 ${idx ? "border-t border-brand-100" : ""}`}>
                  <div className="col-span-2 min-w-0 self-center sm:col-span-1">
                    <div className="text-[15px] font-semibold break-words">{i.name} <span className="font-normal text-brand-500">{i.spec}</span></div>
                    <div className="text-[13px] text-brand-500">사용 가능 {i.usable}{i.unit}</div>
                  </div>
                  <Field label="안전재고" of={i.name} value={v.safety} placeholder={String(i.safety_stock)} onChange={(safety) => set(i.id, { safety })} />
                  <Field label="발주수량" of={i.name} value={v.reorder} placeholder={String(i.reorder_qty)} onChange={(reorder) => set(i.id, { reorder })} />
                  <div className="col-span-2 sm:col-span-1">
                    <Supplier suppliers={suppliers} of={i.name} value={v.supplier || i.supplier_id || ""} empty="미지정" onChange={(supplier) => set(i.id, { supplier: supplier === i.supplier_id ? "" : supplier })} />
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="fixed inset-x-0 bottom-0 z-10 border-t border-brand-200 bg-white">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <span role="status" className="text-sm text-brand-600">{filled.length ? `${filled.length}개 품목을 채웠습니다.` : "채운 품목만 저장됩니다."}</span>
              <button type="button" className="btn" disabled={pending || !filled.length} onClick={submit}>{pending ? "저장 중..." : "기준 저장"}</button>
              {error && <p role="alert" className="w-full text-sm text-low-700">{error}</p>}
            </div>
          </div>
        </fieldset>
      )}
    </div>
  );
}

function Field({ label, of, value, placeholder, onChange }: { label: string; of?: string; value: string; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-xs text-brand-600">
      {label}
      <input type="number" min={0} step={1} inputMode="numeric" aria-label={of ? `${of} ${label}` : `한꺼번에 넣을 ${label}`}
        className="input mt-1 min-h-11 text-right text-base" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Supplier({ suppliers, of, value, empty, onChange }: { suppliers: { id: string; company: string }[]; of?: string; value: string; empty: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-xs text-brand-600">
      거래처
      <select aria-label={of ? `${of} 거래처` : "한꺼번에 넣을 거래처"} className="input mt-1 min-h-11 text-base" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company}</option>)}
      </select>
    </label>
  );
}
