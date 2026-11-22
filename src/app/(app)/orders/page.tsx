import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, fmtDate } from "@/lib/format";
import { generateDrafts } from "./actions";

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const { all } = await searchParams;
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
          <h1 className="text-xl font-bold">발주</h1>
          <p className="text-sm text-zinc-500">승인 대기 발주안을 확인하고 승인하면 거래처로 카톡이 발송됩니다.</p>
        </div>
        <form action={generateDrafts}>
          <button className="btn-outline">재고 기준으로 발주안 다시 만들기</button>
        </form>
      </div>

      <div className="flex gap-2 text-sm">
        <Link href="/orders" className={!all ? "font-semibold underline" : "text-zinc-500"}>
          진행 중
        </Link>
        <Link href="/orders?all=1" className={all ? "font-semibold underline" : "text-zinc-500"}>
          전체 내역
        </Link>
      </div>

      {sorted.length === 0 ? (
        <p className="card text-sm text-zinc-400">발주가 없습니다.</p>
      ) : (
        <ul className="card divide-y divide-zinc-100 p-0">
          {sorted.map((o) => {
            const s = o.suppliers as unknown as { company: string; rep_name: string | null } | null;
            return (
              <li key={o.id}>
                <Link href={`/orders/${o.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50">
                  <div>
                    <div className="font-medium">
                      {s?.company} {s?.rep_name && <span className="font-normal text-zinc-500">· {s.rep_name}</span>}
                    </div>
                    <div className="text-xs text-zinc-500">
                      품목 {(o.order_lines as unknown[]).length}개 · 생성 {fmtDate(o.created_at)}
                      {o.sent_at && ` · 발송 ${fmtDate(o.sent_at)}`}
                      {o.received_at && ` · 입고 ${fmtDate(o.received_at)}`}
                    </div>
                  </div>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-xs ${ORDER_STATUS[o.status].className}`}>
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
