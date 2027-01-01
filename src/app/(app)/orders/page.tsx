import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, fmtDate } from "@/lib/format";
import { generateDrafts } from "./actions";

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ all?: string; generation?: string }> }) {
  const { all, generation } = await searchParams;
  const { supabase, clinic } = await getContext();
  let query = supabase
    .from("orders")
    .select("id, status, created_at, sent_at, received_at, suppliers(company, rep_name), order_lines(id)")
    .eq("clinic_id", clinic.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (!all) query = query.in("status", ["draft", "sent", "confirmed"]);
  const { data: orders } = await query;

  const order = ["draft", "sent", "confirmed", "received", "cancelled"];
  const sorted = [...(orders ?? [])].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">발주</h1>
          <p className="page-desc">승인 후 발주를 열어 채널별 발송 상태와 거래처 확인 여부를 살펴보세요.</p>
        </div>
        {generation === "failed" && <p role="alert">발주안 생성 실패. 다시 시도하세요.</p>}
        <div className="flex flex-wrap gap-2">
          <form action={generateDrafts}>
            <button className="btn-outline">재고 기준으로 발주안 다시 만들기</button>
          </form>
          <Link href="/orders/new" className="btn">품목 골라 발주하기</Link>
        </div>
      </div>

      <div className="inline-flex rounded-lg bg-brand-200/60 p-1 text-sm">
        {[
          { href: "/orders", label: "진행 중", on: !all },
          { href: "/orders?all=1", label: "전체 내역", on: !!all },
        ].map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`rounded-md px-3 py-1.5 transition ${
              t.on ? "bg-white font-semibold text-brand-800 shadow-sm" : "text-brand-500 hover:text-brand-800"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {sorted.length === 0 ? (
        <p className="card py-10 text-center text-sm text-brand-500">발주가 없습니다.</p>
      ) : (
        <ul className="card divide-y divide-brand-100 p-0">
          {sorted.map((o) => {
            const s = o.suppliers as unknown as { company: string; rep_name: string | null } | null;
            return (
              <li key={o.id}>
                <Link
                  href={`/orders/${o.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-4 transition first:rounded-t-xl last:rounded-b-xl hover:bg-brand-50/40"
                >
                  <div>
                    <div className="font-medium">
                      {s?.company} {s?.rep_name && <span className="font-normal text-brand-500">· {s.rep_name}</span>}
                    </div>
                    <div className="text-xs text-brand-500">
                      품목 {(o.order_lines as unknown[]).length}개 · 생성 {fmtDate(o.created_at)}
                      {o.sent_at && ` · 승인 ${fmtDate(o.sent_at)}`}
                      {o.received_at && ` · 입고 ${fmtDate(o.received_at)}`}
                    </div>
                  </div>
                  <span className={`shrink-0 ${ORDER_STATUS[o.status].className}`}>
                    {ORDER_STATUS[o.status].label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
