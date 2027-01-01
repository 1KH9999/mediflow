import { fmtDate, fmtDateTime } from "@/lib/format";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
export type Receipt = {
  id: string;
  source: string;
  document_no: string | null;
  document_date: string | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
  suppliers: { company: string } | null;
  receipt_lines: {
    id: string; line_no: number; quantity: number; unit: string; unit_price: number | null;
    expiry_date: string | null; lot_no: string | null; items: { name: string; spec: string | null };
  }[];
};

export const RECEIPT_COLUMNS =
  "id, source, document_no, document_date, note, created_at, created_by, suppliers(company), receipt_lines(id, line_no, quantity, unit, unit_price, expiry_date, lot_no, items(name, spec))";

const SOURCE: Record<string, string> = { manual: "직접 입력", photo: "사진", barcode: "바코드" };

/** 입고 처리한 직원 이름 (user_id → 표시 이름) */
export async function memberNames(supabase: Supabase, clinicId: string) {
  const { data } = await supabase.from("clinic_members").select("user_id, display_name").eq("clinic_id", clinicId);
  return new Map((data ?? []).map((m) => [m.user_id as string, m.display_name as string | null]));
}

export function ReceiptRounds({ receipts, names, numbered }: { receipts: Receipt[]; names: Map<string, string | null>; numbered: boolean }) {
  return (
    <ol className="space-y-4">
      {receipts.map((r, i) => (
        <li key={r.id} className="border-t border-brand-100 pt-4 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
            <strong>{numbered ? `${i + 1}차 입고` : (r.suppliers?.company ?? "거래처 미지정")}</strong>
            <time dateTime={r.created_at} className="text-brand-600">{fmtDateTime(r.created_at)}</time>
            <span className="text-brand-600">{(r.created_by && names.get(r.created_by)) || "이름 없음"}</span>
            <span className="text-brand-500">{SOURCE[r.source]}</span>
            {(r.document_no || r.document_date) && (
              <span className="break-all text-brand-500">문서 {r.document_no} {r.document_date && fmtDate(r.document_date)}</span>
            )}
          </div>
          <ul className="mt-2 space-y-1 text-sm">
            {[...r.receipt_lines].sort((a, b) => a.line_no - b.line_no).map((l) => (
              <li key={l.id} className="flex flex-wrap gap-x-3 break-all">
                <span>{l.items.name} <span className="text-brand-500">{l.items.spec}</span></span>
                <strong>{l.quantity}{l.unit}</strong>
                <span className="text-brand-600">LOT {l.lot_no ?? "미지정"}</span>
                <span className="text-brand-600">유효기간 {l.expiry_date ?? "미지정"}</span>
                {l.unit_price !== null && <span className="text-brand-500">단가 {l.unit_price.toLocaleString("ko-KR")}원</span>}
              </li>
            ))}
          </ul>
          {r.note && <p className="mt-1 text-sm text-brand-600">메모: {r.note}</p>}
        </li>
      ))}
    </ol>
  );
}
