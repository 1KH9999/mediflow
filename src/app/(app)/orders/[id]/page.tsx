import { notFound } from "next/navigation";
import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, fmtDateTime, formatPhone } from "@/lib/format";
import { isKakaoConfigured } from "@/lib/notify";
import { DraftEditor, ReceiveForm, SentActions, type OrderLine } from "./order-client";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await getContext();
  const { data: order } = await supabase
    .from("orders")
    .select(
      "id, status, note, created_at, sent_at, confirmed_at, received_at, cancelled_at, suppliers(company, rep_name, phone), order_lines(id, quantity, received_quantity, received_expiry, received_lot, items(id, name, spec, unit, safety_stock))",
    )
    .eq("id", id)
    .maybeSingle();
  if (!order) notFound();

  const { data: notes } = await supabase
    .from("notifications")
    .select("id, to_phone, body, status, error, created_at")
    .eq("order_id", id)
    .eq("kind", "order_request")
    .order("created_at", { ascending: false });

  const supplier = order.suppliers as unknown as { company: string; rep_name: string | null; phone: string };
  const lines = (order.order_lines as unknown as OrderLine[]).sort((a, b) => a.items.name.localeCompare(b.items.name));
  const status = ORDER_STATUS[order.status];
  const latest = notes?.[0];
  const expires = new Date(new Date(order.sent_at).getTime() + 7 * 86400000);
  const valid = expires > new Date();

  return (
    <div className="space-y-6">
      <Link href="/orders" className="text-sm text-brand-500 underline">
        ← 발주 목록
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">
            {supplier.company} {supplier.rep_name && <span className="font-normal text-brand-500">· {supplier.rep_name}</span>}
          </h1>
          <p className="text-sm text-brand-500">{formatPhone(supplier.phone)}</p>
        </div>
        <span className={`${status.className} px-3 py-1 text-sm`}>{status.label}</span>
      </div>

      <ol className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-brand-500">
        <li>생성 {fmtDateTime(order.created_at)}</li>
        {order.sent_at && <li>승인 {fmtDateTime(order.sent_at)}</li>}
        {order.confirmed_at && <li>거래처 확인 {fmtDateTime(order.confirmed_at)}</li>}
        {order.received_at && <li>입고 {fmtDateTime(order.received_at)}</li>}
        {order.cancelled_at && <li>취소 {fmtDateTime(order.cancelled_at)}</li>}
      </ol>

      {order.status === "draft" && (
        <DraftEditor orderId={order.id} lines={lines} note={order.note ?? ""} kakaoReady={isKakaoConfigured()} />
      )}

      {(order.status === "sent" || order.status === "confirmed") && (
        <>
          {order.status === "sent" && (
            <p className="card text-sm" role="status">
              {!valid ? "확인 링크가 만료되었습니다. 거래처에 직접 확인하세요."
                : latest?.status === "sent" ? "솔라피 접수 완료 · 거래처 확인 대기"
                : latest?.status === "pending" ? "접수 여부 확인 필요 · 솔라피 내역 확인 후 5분 뒤 재시도 가능"
                : latest?.status === "failed" ? "발송 실패 · 내역 확인 후 재시도하거나 직접 보내세요."
                : "자동 발송되지 않았습니다. 발송 기록과 설정을 확인하거나 직접 보내세요."}
              {valid && " · 링크 만료 " + fmtDateTime(expires.toISOString())}
            </p>
          )}
          <SentActions orderId={order.id} body={valid ? latest?.body : undefined}
            previous={latest?.id ?? null} canSend={order.status === "sent" && valid && isKakaoConfigured()} />
          <ReceiveForm orderId={order.id} lines={lines} />
        </>
      )}

      {(order.status === "received" || order.status === "cancelled") && (
        <section className="card">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">품목</th>
                <th className="th">발주</th>
                <th className="th">입고</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="td">
                    {l.items.name} <span className="text-brand-500">{l.items.spec}</span>
                  </td>
                  <td className="td">
                    {l.quantity} {l.items.unit}
                  </td>
                  <td className="td">{l.received_quantity ?? "-"} {l.received_expiry} {l.received_lot}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {order.status === "received" && <Link href="/count" className="text-sm underline">재고 실사에서 현재 수량 정정하기 (입고 이력 유지)</Link>}
          {order.note && <p className="mt-3 text-sm text-brand-600">요청사항: {order.note}</p>}
        </section>
      )}

      {!!notes?.length && (
        <section className="card">
          <h2 className="card-title">발송 기록</h2>
          <ul className="space-y-2 text-sm">
            {notes.map((n) => (
              <li key={n.id} className="flex flex-wrap gap-2">
                <span className="text-brand-500">{fmtDateTime(n.created_at)}</span>
                <span>
                  {n.status === "sent" && "솔라피 접수"}
                  {n.status === "skipped" && "⏸ 미발송 (알림톡 설정 전)"}
                  {n.status === "failed" && `❌ 실패: ${n.error}`}
                  {n.status === "pending" && "접수 확인 필요"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
