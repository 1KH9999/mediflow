import { notFound } from "next/navigation";
import Link from "next/link";
import { getContext } from "@/lib/context";
import {
  availableChannels, CHANNEL_LABEL, CHANNELS, defaultChannels, deliveryState, DELIVERY_TEXT, isMockRef, latestAttempt,
  type Attempt, type Channel,
} from "@/lib/delivery/channels";
import { isEmailConfigured } from "@/lib/delivery/email";
import { buildOrderMessage, siteUrl } from "@/lib/delivery/order-message";
import { ORDER_STATUS, fmtDateTime, formatPhone } from "@/lib/format";
import { isKakaoConfigured } from "@/lib/notify";
import { OrderReceipts } from "../../receive/order-receipts";
import { DeliveryPanel, DraftEditor, type DeliveryRow, type OrderLine } from "./order-client";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, clinic } = await getContext();
  const { data: order } = await supabase
    .from("orders")
    .select(
      "id, status, note, confirm_token, created_at, sent_at, confirmed_at, received_at, cancelled_at, suppliers(company, rep_name, phone, email, preferred_channel), order_lines(id, quantity, received_quantity, received_expiry, received_lot, items(id, name, spec, unit, safety_stock))",
    )
    .eq("id", id)
    .eq("clinic_id", clinic.id)
    .maybeSingle();
  if (!order) notFound();

  const [{ data: notes, error: notesError }, { count: receiptCount, error: receiptsError }] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, channel, body, status, error, provider_ref, created_at")
      .eq("order_id", id)
      .eq("kind", "order_request")
      .order("created_at", { ascending: false }),
    supabase.from("receipts").select("id", { count: "exact", head: true }).eq("order_id", id).eq("clinic_id", clinic.id),
  ]);
  // 일부라도 입고한 발주는 처음 수량으로 다시 보내거나 취소할 수 없다.
  const untouched = !receiptsError && !receiptCount;

  const supplier = order.suppliers as unknown as {
    company: string; rep_name: string | null; phone: string | null; email: string | null; preferred_channel: string;
  };
  const lines = (order.order_lines as unknown as OrderLine[]).sort((a, b) => a.items.name.localeCompare(b.items.name));
  const status = ORDER_STATUS[order.status];
  const attempts = (notes ?? []) as (Attempt & { body: string })[];
  const now = new Date();
  const expires = new Date(new Date(order.sent_at).getTime() + 7 * 86400000);
  const valid = expires > now;

  const recipient = (c: Channel) => (c === "email" ? supplier.email : supplier.phone && formatPhone(supplier.phone));
  const configured = { alimtalk: isKakaoConfigured(), email: isEmailConfigured() };
  const usable = availableChannels(supplier);
  const rows: DeliveryRow[] = CHANNELS.filter((c) => usable.includes(c) || latestAttempt(attempts, c)).map((c) => {
    const last = latestAttempt(attempts, c);
    return {
      channel: c,
      recipient: recipient(c),
      configured: configured[c],
      previous: last?.id ?? null,
      state: deliveryState(last, now.getTime()),
      error: last?.error ?? null,
      mock: isMockRef(last?.provider_ref),
      at: last?.created_at ?? null,
    };
  });
  const site = siteUrl();
  // 자동 발송을 하지 않은 발주도 링크와 메시지를 복사할 수 있어야 한다.
  const body = site
    ? buildOrderMessage({ site, token: order.confirm_token, clinic, note: order.note, lines }).body
    : attempts[0]?.body;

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
          <p className="text-sm break-all text-brand-500">
            {[formatPhone(supplier.phone), supplier.email].filter(Boolean).join(" · ")}
          </p>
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
        <DraftEditor
          orderId={order.id}
          lines={lines}
          note={order.note ?? ""}
          channels={usable.map((c) => ({ channel: c, recipient: recipient(c) ?? "", configured: configured[c] }))}
          defaultSelected={defaultChannels(supplier.preferred_channel, supplier)}
        />
      )}

      {(order.status === "sent" || order.status === "confirmed") && (
        <>
          <p className="card text-sm" role="status">
            {order.status === "confirmed"
              ? `거래처가 주문을 확인했습니다 · ${fmtDateTime(order.confirmed_at)}`
              : valid
                ? `거래처가 아직 주문을 확인하지 않았습니다 · 링크 만료 ${fmtDateTime(expires.toISOString())}`
                : "확인 링크가 만료되었습니다. 거래처에 직접 확인하세요."}
          </p>
          {notesError ? (
            <p className="card text-sm text-low-700" role="alert">발송 기록을 불러오지 못했습니다. 다시 보내기 전에 새로고침하세요.</p>
          ) : null}
          <DeliveryPanel
            orderId={order.id}
            body={valid && untouched ? body : undefined}
            rows={notesError ? [] : rows}
            canSend={order.status === "sent" && valid && untouched}
            canCancel={untouched}
          />
          <OrderReceipts orderId={order.id} />
        </>
      )}

      {order.status === "received" && !untouched && <OrderReceipts orderId={order.id} />}
      {(order.status === "received" || order.status === "cancelled") && untouched && (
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

      {attempts.length > 0 && (
        <section className="card">
          <h2 className="card-title">발송 기록</h2>
          <ul className="space-y-2 text-sm">
            {attempts.map((n) => {
              const state = deliveryState(n, now.getTime());
              return (
              <li key={n.id} className="flex flex-wrap gap-2">
                <span className="text-brand-500">{fmtDateTime(n.created_at)}</span>
                <span>
                  {CHANNEL_LABEL[n.channel ?? "alimtalk"]} · {DELIVERY_TEXT[state].label}
                  {isMockRef(n.provider_ref) && " (모의)"}
                  {n.error && state !== "skipped" && `: ${n.error}`}
                </span>
              </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
