"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { saveCount, type CountLine } from "./actions";

type Lot = { id: string; expiry_date: string | null; lot_no: string | null; quantity: number };
export type CountItem = {
  id: string;
  name: string;
  spec: string | null;
  unit: string;
  safety_stock: number;
  lots: Lot[];
};

type Row = {
  key: string;
  lot_id: string | null;
  expiry_date: string;
  lot_no: string;
  quantity: string;
  original: number | null;
};

let seq = 0;
const newRow = (): Row => ({ key: `n${++seq}`, lot_id: null, expiry_date: "", lot_no: "", quantity: "", original: null });

export function CountForm({ items, today, limit }: { items: CountItem[]; today: string; limit: string }) {
  const [rows, setRows] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(
      items.map((i) => [
        i.id,
        i.lots.length
          ? i.lots.map((l) => ({
              key: l.id,
              lot_id: l.id,
              expiry_date: l.expiry_date ?? "",
              lot_no: l.lot_no ?? "",
              quantity: String(l.quantity),
              original: l.quantity,
            }))
          : [newRow()],
      ]),
    ),
  );
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ error?: string; drafted?: number } | null>(null);

  const update = (itemId: string, key: string, patch: Partial<Row>) =>
    setRows((r) => ({ ...r, [itemId]: r[itemId].map((x) => (x.key === key ? { ...x, ...patch } : x)) }));
  const addRow = (itemId: string) => setRows((r) => ({ ...r, [itemId]: [...r[itemId], newRow()] }));
  const removeRow = (itemId: string, key: string) =>
    setRows((r) => ({ ...r, [itemId]: r[itemId].filter((x) => x.key !== key) }));

  const changed = useMemo(() => {
    let n = 0;
    for (const list of Object.values(rows))
      for (const r of list) {
        if (r.lot_id && r.quantity !== String(r.original)) n++;
        if (!r.lot_id && r.quantity !== "") n++;
      }
    return n;
  }, [rows]);

  // 사용 가능 합계: 유효기간이 지난 행(expiry < 오늘)은 제외
  const isExpired = (r: Row) => !!r.expiry_date && r.expiry_date < today;
  const total = (itemId: string) =>
    rows[itemId].reduce((s, r) => s + (isExpired(r) ? 0 : Number(r.quantity) || 0), 0);
  const expiredTotal = (itemId: string) =>
    rows[itemId].reduce((s, r) => s + (isExpired(r) ? Number(r.quantity) || 0 : 0), 0);

  function submit() {
    const lines: CountLine[] = [];
    for (const [itemId, list] of Object.entries(rows)) {
      for (const r of list) {
        if (r.quantity.trim() === "") {
          if (!r.lot_id && (r.expiry_date || r.lot_no.trim())) {
            setQ("");
            setResult({ error: `${items.find(i => i.id === itemId)?.name}의 새 로트에 수량을 입력하세요.` });
            return;
          }
          if (r.lot_id) {
            setQ("");
            setResult({ error: "기존 재고 수량칸을 비울 수 없습니다. 없으면 0을 입력하세요." });
            return;
          }
          continue;
        }
        const qty = Number(r.quantity);
        if (!Number.isInteger(qty) || qty < 0 || qty > 2147483647) {
          setResult({ error: "수량은 0~2,147,483,647 사이의 정수로 입력해 주세요." });
          return;
        }
        if (r.lot_id && qty === r.original) continue; // 변경 없음
        lines.push({
          item_id: itemId,
          lot_id: r.lot_id,
          expiry_date: r.expiry_date || null,
          lot_no: r.lot_no.trim() || null,
          quantity: qty,
        });
      }
    }
    start(async () => {
      const res = await saveCount(lines, note);
      setResult(res);
      if (!("error" in res)) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  if (result && "drafted" in result && result.drafted !== undefined) {
    return (
      <div className="card space-y-3 text-center">
        <p className="text-lg font-semibold">실사가 저장되었습니다.</p>
        {result.drafted > 0 ? (
          <>
            <p className="text-sm text-brand-600">
              안전재고 미만 품목 <b>{result.drafted}개</b>가 발주안에 추가되었습니다. 발주안에서 거래처와 수량을 확인하세요.
            </p>
            <Link href="/orders" className="btn">
              발주안 확인하기
            </Link>
          </>
        ) : (
          <p className="text-sm text-brand-600">새로 발주가 필요한 품목은 없습니다.</p>
        )}
        <div>
          <Link href="/" className="text-sm underline">
            대시보드로
          </Link>
        </div>
      </div>
    );
  }

  const search = q.trim().toLowerCase();
  const visible = items.filter((i) => !search ||
    `${i.name} ${i.spec ?? ""} ${rows[i.id].map(r => r.lot_no).join(" ")}`.toLowerCase().includes(search));

  return (
    <fieldset disabled={pending} className="min-w-0 space-y-4 pb-40">
      <input type="search" aria-label="품목·규격·로트 검색" className="input text-base" placeholder="품목·규격·로트 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      {search && <p role="status" className="text-sm text-brand-600">검색 결과 {visible.length}개 · 숨겨진 품목의 입력도 함께 저장됩니다.</p>}
      {items.length === 0 && (
        <p className="card text-sm text-brand-500">
          등록된 품목이 없습니다. <Link href="/items" className="underline">품목을 먼저 등록</Link>해 주세요.
        </p>
      )}
      {visible.map((item) => {
        const t = total(item.id);
        const ex = expiredTotal(item.id);
        return (
          <div key={item.id} className="card space-y-2 px-4 sm:px-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 break-all">
              <div className="font-medium">
                {item.name} <span className="text-sm font-normal text-brand-500">{item.spec}</span>
              </div>
              <div className={`text-sm ${t < item.safety_stock ? "font-semibold text-red-600" : "text-brand-500"}`}>
                사용 가능 {t} {item.unit} / 안전재고 {item.safety_stock}
                {ex > 0 && <span className="ml-1 font-normal text-red-600">(만료 {ex})</span>}
              </div>
            </div>
            {rows[item.id].map((r) => {
              const expired = isExpired(r);
              return (
                <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_2.75rem] items-end gap-2 border-t border-brand-100 pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem_2.75rem]">
                  <label className="col-span-2 min-w-0 text-xs text-brand-600 sm:col-span-1">
                    유효기간 {expired ? <strong className="text-red-600">만료 · 합계 제외</strong> :
                      r.expiry_date && r.expiry_date <= limit && <strong className="text-low-700">{r.expiry_date === today ? "오늘까지" : "만료 임박"}</strong>}
                    {r.lot_id ? <span className="flex min-h-11 items-center text-base">{r.expiry_date || "미지정"}</span> : <input
                    type="date"
                    className={`input min-h-11 min-w-0 text-base ${expired ? "border-red-400 text-red-600" : ""}`}
                    value={r.expiry_date}
                    onChange={(e) => update(item.id, r.key, { expiry_date: e.target.value })}
                    aria-label="유효기간"
                    />}
                  </label>
                  <label className="col-span-2 min-w-0 text-xs text-brand-600 sm:col-span-1">
                    로트 번호
                    {r.lot_id ? <span className="flex min-h-11 items-center text-base break-all">{r.lot_no || "미지정"}</span> : <input
                    className="input min-h-11 text-base"
                    placeholder="LOT (선택)"
                    value={r.lot_no}
                    onChange={(e) => update(item.id, r.key, { lot_no: e.target.value })}
                    />}
                  </label>
                  <label className="min-w-0 text-xs text-brand-600">
                    수량 ({item.unit})
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    className={`input min-h-11 text-right text-base ${r.lot_id && r.quantity !== String(r.original) ? "border-blue-500 bg-blue-50" : ""}`}
                    placeholder="수량"
                    value={r.quantity}
                    onChange={(e) => update(item.id, r.key, { quantity: e.target.value })}
                  />
                  </label>
                  {r.lot_id ? (
                    <span className="w-6" />
                  ) : (
                    <button
                      type="button"
                      className="h-11 w-11 text-brand-500 hover:text-red-600"
                      onClick={() => removeRow(item.id, r.key)}
                      aria-label="행 삭제"
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}
            <button type="button" className="min-h-11 text-sm text-brand-600 underline" onClick={() => addRow(item.id)}>
              + 다른 유효기간 추가
            </button>
          </div>
        );
      })}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-brand-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <input className="input min-w-0 flex-1 text-base" placeholder="메모 (선택)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn" disabled={pending || !items.length} onClick={submit}>
            {pending ? "저장 중..." : `실사 저장 (${changed}건 변경)`}
          </button>
          {result?.error && <p role="alert" className="w-full text-sm text-red-600">{result.error}</p>}
        </div>
      </div>
    </fieldset>
  );
}
