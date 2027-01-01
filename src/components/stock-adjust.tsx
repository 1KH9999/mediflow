"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCount, type CountLine } from "@/app/(app)/count/actions";

export type ShelfItem = { id: string; name: string; spec: string | null; unit: string };
export type StockLot = { id: string; item_id: string; quantity: number; expiry_date: string | null; lot_no: string | null };

export function StockAdjust({ item, lots }: { item: ShelfItem; lots: StockLot[] }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <>
      <button type="button" className="text-sm font-semibold text-brand-700 underline underline-offset-4" onClick={() => { setMessage(""); setOpen(true); }} aria-label={`${item.name} 재고 조절`}>
        수량 조절
      </button>
      {message && <span role="status" className="text-center text-xs text-brand-600">{message}</span>}
      {open && <AdjustForm item={item} lots={lots} onClose={() => setOpen(false)} onSaved={(drafted) => { setOpen(false); setMessage(drafted ? `저장됨 · 발주안 ${drafted}개 추가` : "저장됨"); }} />}
    </>
  );
}

function AdjustForm({ item, lots, onClose, onSaved }: { item: ShelfItem; lots: StockLot[]; onClose: () => void; onSaved: (drafted: number) => void }) {
  const router = useRouter();
  const [quantities, setQuantities] = useState(() => Object.fromEntries(lots.map((lot) => [lot.id, String(lot.quantity)])));
  const [quantity, setQuantity] = useState("");
  const [expiry, setExpiry] = useState("");
  const [lotNo, setLotNo] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lines: CountLine[] = [];
    for (const lot of lots) {
      const value = quantities[lot.id];
      const number = Number(value);
      if (!value.trim() || !Number.isSafeInteger(number) || number < 0) { setError("수량은 0 이상의 정수로 입력해 주세요."); return; }
      if (number !== lot.quantity) lines.push({ item_id: item.id, lot_id: lot.id, expiry_date: lot.expiry_date, lot_no: lot.lot_no, quantity: number });
    }
    if (quantity.trim()) {
      const number = Number(quantity);
      if (!Number.isSafeInteger(number) || number <= 0) { setError("추가할 수량은 1 이상의 정수로 입력해 주세요."); return; }
      lines.push({ item_id: item.id, lot_id: null, expiry_date: expiry || null, lot_no: lotNo.trim() || null, quantity: number });
    } else if (expiry || lotNo.trim()) { setError("새 재고의 수량을 입력해 주세요."); return; }
    if (!lines.length) { setError("변경할 수량을 입력해 주세요."); return; }
    setError("");
    start(async () => {
      try {
        const result = await saveCount(lines, "대시보드 재고 조절");
        if ("error" in result) { setError(result.error ?? "저장하지 못했습니다."); return; }
        router.refresh();
        onSaved(result.drafted);
      } catch { setError("저장하지 못했습니다. 다시 시도해 주세요."); }
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 text-left whitespace-normal" onClick={(e) => { if (e.target === e.currentTarget && !pending) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape" && !pending) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby={`adjust-${item.id}`} className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <h2 id={`adjust-${item.id}`} className="text-lg font-semibold">{item.name} {item.spec} 재고 조절</h2>
        <p className="mt-2 text-sm text-brand-600">유효기간과 로트별 실제 수량을 입력하세요. 다 쓴 재고는 0으로 입력합니다.</p>
        <div className="mt-4 space-y-3">
          {lots.map((lot) => (
            <label key={lot.id} className="flex items-center justify-between gap-3 rounded-xl bg-brand-50 p-3 text-sm">
              <span>{lot.expiry_date ? `유효기간 ${lot.expiry_date}` : "유효기간 미입력"}<br /><span className="text-brand-500">{lot.lot_no ? `LOT ${lot.lot_no}` : "LOT 미입력"}</span></span>
              <span className="flex items-center gap-2"><input aria-label={`${lot.expiry_date || "유효기간 미입력"} ${lot.lot_no || "LOT 미입력"} 수량`} className="input w-24 text-right" type="number" min="0" step="1" required value={quantities[lot.id]} onChange={(e) => setQuantities((v) => ({ ...v, [lot.id]: e.target.value }))} />{item.unit}</span>
            </label>
          ))}
          {!lots.length && <p className="text-sm text-brand-500">등록된 재고가 없습니다. 아래에서 새 재고를 추가하세요.</p>}
        </div>
        <fieldset className="mt-5 space-y-2 border-t border-brand-100 pt-4">
          <legend className="font-semibold">새 재고 추가 (선택)</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-sm">유효기간<input type="date" className="input mt-1" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>
            <label className="text-sm">LOT<input className="input mt-1" value={lotNo} onChange={(e) => setLotNo(e.target.value)} /></label>
            <label className="text-sm">수량 ({item.unit})<input type="number" min="1" step="1" className="input mt-1" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
          </div>
        </fieldset>
        <p className="mt-4 text-xs text-brand-500">저장하면 실사 이력에 기록되고, 부족한 품목은 발주안에 추가될 수 있습니다.</p>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-3"><button type="button" className="px-4 text-sm" disabled={pending} onClick={onClose}>취소</button><button type="submit" className="btn" disabled={pending}>{pending ? "저장 중..." : "저장"}</button></div>
      </form>
    </div>
  );
}
