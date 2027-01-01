import Link from "next/link";
import { getContext } from "@/lib/context";
import { CloseRemainderButton } from "./close-remainder-button";
import { RECEIPT_COLUMNS, ReceiptRounds, memberNames, type Receipt } from "./receipt-rounds";

/** 발주 상세에 넣는 입고 현황: 품목별 누적·남은 수량, 회차별 기록, 입고 등록·잔량 종료. */
export async function OrderReceipts({ orderId }: { orderId: string }) {
  const { supabase, clinic } = await getContext();
  const [orderResult, receiptResult, names] = await Promise.all([
    supabase
      .from("orders")
      .select("status, remainder_closed_at, order_lines(id, quantity, received_quantity, items(name, spec, unit))")
      .eq("id", orderId)
      .eq("clinic_id", clinic.id)
      .maybeSingle(),
    supabase.from("receipts").select(RECEIPT_COLUMNS).eq("order_id", orderId).eq("clinic_id", clinic.id).order("created_at"),
    memberNames(supabase, clinic.id),
  ]);
  if (orderResult.error || receiptResult.error) {
    return <p role="alert" className="card">입고 기록을 불러오지 못했습니다. 새로고침해 주세요.</p>;
  }
  const order = orderResult.data;
  if (!order) return null;
  const receipts = receiptResult.data as unknown as Receipt[];
  const open = order.status === "sent" || order.status === "confirmed";
  if (!open && !receipts.length) return null; // 승인 전·취소, 회차 기록이 없던 시기의 입고

  const lines = (order.order_lines as unknown as {
    id: string; quantity: number; received_quantity: number | null; items: { name: string; spec: string | null; unit: string };
  }[]).sort((a, b) => a.items.name.localeCompare(b.items.name));

  return (
    <section className="card space-y-4" aria-labelledby="order-receipts">
      <h2 id="order-receipts" className="card-title mb-0">입고</h2>
      <ul className="space-y-2 text-sm">
        {lines.map((l) => {
          const received = l.received_quantity ?? 0;
          const left = l.quantity - received;
          return (
            <li key={l.id} className="flex flex-wrap justify-between gap-x-3">
              <span>{l.items.name} <span className="text-brand-500">{l.items.spec}</span></span>
              <span>
                발주 {l.quantity} · 입고 {received}{l.items.unit}
                {left > 0 && <strong className="ml-2 text-low-800">{open ? `${left}${l.items.unit} 대기` : `${left}${l.items.unit} 미입고 종료`}</strong>}
                {left < 0 && <strong className="ml-2 text-low-800">{-left}{l.items.unit} 초과</strong>}
              </span>
            </li>
          );
        })}
      </ul>
      {open && (
        <div className="flex flex-wrap gap-2">
          <Link href={`/receive?order=${orderId}`} className="btn">{receipts.length ? "남은 수량 입고 등록" : "입고 등록"}</Link>
          {receipts.length > 0 && <CloseRemainderButton orderId={orderId} />}
        </div>
      )}
      {receipts.length > 0 && (
        <div className="border-t border-rule pt-4">
          <h3 className="mb-3 font-semibold">입고 회차</h3>
          <ReceiptRounds receipts={receipts} names={names} numbered />
        </div>
      )}
    </section>
  );
}
