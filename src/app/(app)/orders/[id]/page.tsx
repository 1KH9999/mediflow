import { notFound } from "next/navigation";
import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, fmtDateTime } from "@/lib/format";
import { isKakaoConfigured } from "@/lib/notify";
import { DraftEditor, ReceiveForm, SentActions, type OrderLine } from "./order-client";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await getContext();
  const { data: order } = await supabase
    .from("orders")
    .select(
      "id, status, note, created_at, sent_at, confirmed_at, received_at, cancelled_at, suppliers(company, rep_name, phone), order_lines(id, quantity, received_quantity, items(id, name, spec, unit, safety_stock))",
    )
    .eq("id", id)
    .maybeSingle();
  if (!order) notFound();

  const { data: notes } = await supabase
    .from("notifications")
    .select("id, to_phone, body, status, error, created_at")
    .eq("order_id", id)
    .order("created_at", { ascending: false });

  const supplier = order.suppliers as unknown as { company: string; rep_name: string | null; phone: string };
  const lines = (order.order_lines as unknown as OrderLine[]).sort((a, b) => a.items.name.localeCompare(b.items.name));
  const status = ORDER_STATUS[order.status];
  const latestBody = notes?.[0]?.body;

  return (
    <div className="space-y-6">
      <Link href="/orders" className="text-sm text-zinc-500 underline">
        ← 발주 목록
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {supplier.company} {supplier.rep_name && <span className="font-normal text-zinc-500">· {supplier.rep_name}</span>}
          </h1>
          <p className="text-sm text-zinc-500">{supplier.phone.replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3")}</p>
        </div>
        <span className={`rounded px-2 py-1 text-sm ${status.className}`}>{status.label}</span>
      </div>

      <ol className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-zinc-500">
        <li>생성 {fmtDateTime(order.created_at)}</li>
        {order.sent_at && <li>발송 {fmtDateTime(order.sent_at)}</li>}
        {order.confirmed_at && <li>거래처 확인 {fmtDateTime(order.confirmed_at)}</li>}
        {order.received_at && <li>입고 {fmtDateTime(order.received_at)}</li>}
        {order.cancelled_at && <li>취소 {fmtDateTime(order.cancelled_at)}</li>}
      </ol>

      {order.status === "draft" && (
        <DraftEditor orderId={order.id} lines={lines} note={order.note ?? ""} kakaoReady={isKakaoConfigured()} />
      )}

      {(order.status === "sent" || order.status === "confirmed") && (
        <>
          <SentActions orderId={order.id} body={latestBody} />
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
                    {l.items.name} <span className="text-zinc-400">{l.items.spec}</span>
                  </td>
                  <td className="td">
                    {l.quantity} {l.items.unit}
                  </td>
                  <td className="td">{l.received_quantity ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {order.note && <p className="mt-3 text-sm text-zinc-600">요청사항: {order.note}</p>}
        </section>
      )}

      {!!notes?.length && (
        <section className="card">
          <h2 className="mb-2 font-semibold">발송 기록</h2>
          <ul className="space-y-2 text-sm">
            {notes.map((n) => (
              <li key={n.id} className="flex flex-wrap gap-2">
                <span className="text-zinc-500">{fmtDateTime(n.created_at)}</span>
                <span>
                  {n.status === "sent" && "✅ 카톡 발송"}
                  {n.status === "skipped" && "⏸ 미발송 (알림톡 설정 전)"}
                  {n.status === "failed" && `❌ 실패: ${n.error}`}
                  {n.status === "pending" && "대기"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
