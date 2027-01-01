import Link from "next/link";
import { getContext } from "@/lib/context";
import { todayKST } from "@/lib/format";
import type { OpenOrder, ReceiveItem } from "./lines";
import { RECEIPT_COLUMNS, ReceiptRounds, memberNames, type Receipt } from "./receipt-rounds";
import { ReceiveForm } from "./receive-form";

const PAGE = 1000; // Supabase가 한 번에 돌려주는 최대 행 수

export default async function ReceivePage({ searchParams }: { searchParams: Promise<{ order?: string | string[] }> }) {
  const { order: orderParam } = await searchParams;
  const { supabase, clinic } = await getContext();

  async function allItems() {
    const items: ReceiveItem[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("items").select("id, name, spec, unit, active").eq("clinic_id", clinic.id)
        .order("name").order("id").range(from, from + PAGE - 1);
      if (error) return null;
      items.push(...data);
      if (data.length < PAGE) return items;
    }
  }

  const [items, orderResult, supplierResult, recentResult, names] = await Promise.all([
    allItems(),
    supabase
      .from("orders")
      .select("id, supplier_id, sent_at, suppliers(company), order_lines(item_id, quantity, received_quantity)")
      .eq("clinic_id", clinic.id)
      .in("status", ["sent", "confirmed"])
      .order("sent_at", { ascending: false }),
    supabase.from("suppliers").select("id, company").eq("clinic_id", clinic.id).eq("active", true).order("company"),
    supabase.from("receipts").select(RECEIPT_COLUMNS).eq("clinic_id", clinic.id).order("created_at", { ascending: false }).limit(10),
    memberNames(supabase, clinic.id),
  ]);
  if (!items || orderResult.error || supplierResult.error) {
    return <p role="alert" className="card">입고 화면을 불러오지 못했습니다. 새로고침해 주세요.</p>;
  }

  const orders: OpenOrder[] = orderResult.data.map((o) => ({
    id: o.id,
    supplier_id: o.supplier_id,
    company: (o.suppliers as unknown as { company: string }).company,
    sent_at: o.sent_at,
    lines: o.order_lines.map((l) => ({ item_id: l.item_id, quantity: l.quantity, received: l.received_quantity ?? 0 })),
  }));
  // 사용 중지한 품목은 진행 중인 발주에 남아 있을 때만 쓴다.
  const usable = items.filter((i) => i.active || orders.some((o) => o.lines.some((l) => l.item_id === i.id)));
  const requested = typeof orderParam === "string" ? orderParam : "";
  const found = orders.some((o) => o.id === requested);
  const recent = (recentResult.data ?? []) as unknown as Receipt[];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="page-title">입고</h1>
        <p className="page-desc">받은 물건을 직접 입력하거나 거래명세서 사진, 바코드로 채운 뒤 확인하고 확정하세요.</p>
      </div>
      {requested && !found && (
        <p role="status" className="rounded-lg bg-low-50 p-3 text-sm text-low-800">
          이 발주는 지금 입고할 수 없습니다. 이미 끝났거나 승인 전인 발주입니다. <Link className="link" href="/orders?all=1">발주 내역 보기</Link>
        </p>
      )}
      {usable.length === 0 ? (
        <p className="card text-sm text-brand-500">
          등록된 품목이 없습니다. <Link href="/items" className="link">품목을 먼저 등록</Link>해 주세요.
        </p>
      ) : (
        <ReceiveForm key={requested} items={usable} orders={orders} suppliers={supplierResult.data} initialOrderId={found ? requested : ""} today={todayKST()} />
      )}
      {recentResult.error && <p role="alert" className="card">최근 입고를 불러오지 못했습니다.</p>}
      {recent.length > 0 && (
        <section className="card mb-24" aria-labelledby="recent-receipts">
          <h2 id="recent-receipts" className="card-title">최근 입고</h2>
          <ReceiptRounds receipts={recent} names={names} numbered={false} />
        </section>
      )}
    </div>
  );
}
