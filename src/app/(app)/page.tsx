import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, daysUntil, fmtMonthDay, todayKST } from "@/lib/format";
import { StockShelf } from "@/components/stock-shelf";

export default async function Dashboard() {
  const { supabase, clinic } = await getContext();

  const today = todayKST();
  const limit = todayKST(clinic.expiry_alert_days);

  const [{ data: items }, { data: lots }, { data: stockLots }, { data: orders }, { data: lastCount }] = await Promise.all([
    supabase
      .from("item_stock")
      .select("id, name, spec, unit, usable, expired, on_order, safety_stock, supplier_id")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("name"),
    supabase
      .from("stock_lots")
      .select("id, quantity, expiry_date, lot_no, items!inner(name, spec, unit)")
      .eq("items.active", true)
      .eq("clinic_id", clinic.id)
      .gt("quantity", 0)
      .not("expiry_date", "is", null)
      .lte("expiry_date", limit)
      .order("expiry_date"),
    supabase
      .from("stock_lots")
      .select("id, item_id, quantity, expiry_date, lot_no")
      .eq("clinic_id", clinic.id)
      .gt("quantity", 0)
      .order("expiry_date"),
    supabase
      .from("orders")
      .select("id, status, created_at, suppliers(company, rep_name), order_lines(id)")
      .eq("clinic_id", clinic.id)
      .in("status", ["draft", "sent", "confirmed"])
      .order("created_at"),
    supabase
      .from("stock_counts")
      .select("counted_at")
      .eq("clinic_id", clinic.id)
      .order("counted_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const noSupplier = (items ?? []).filter((i) => !i.supplier_id);
  const drafts = (orders ?? []).filter((o) => o.status === "draft");
  const daysSinceCount = lastCount ? -daysUntil(new Date(lastCount.counted_at).toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" })) : null;
  const supplierOf = (o: NonNullable<typeof orders>[number]) =>
    o.suppliers as unknown as { company: string; rep_name: string | null } | null;

  const draftSummary = (() => {
    if (drafts.length !== 1) return `거래처 ${drafts.length}곳에 보낼 발주안이 있습니다.`;
    const s = supplierOf(drafts[0]);
    const who = s ? `${s.company}${s.rep_name ? ` ${s.rep_name} 님` : ""}께` : "거래처에";
    return `${who} 품목 ${(drafts[0].order_lines as unknown[]).length}개를 요청합니다.`;
  })();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">재고 수위</h1>
          <p className="page-desc">점선 아래로 내려간 품목은 발주가 필요합니다. {fmtMonthDay(today, true)} 기준.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span className="text-sm text-brand-600">
            {lastCount
              ? `마지막 실사 ${fmtMonthDay(lastCount.counted_at)}, ${daysSinceCount === 0 ? "오늘" : `${daysSinceCount}일 전`}`
              : "아직 실사 기록이 없어요"}
          </span>
          <Link href="/count" className="btn">
            재고 실사 시작
          </Link>
        </div>
      </div>

      <StockShelf items={items ?? []} lots={stockLots} />

      {drafts.length > 0 && (
        <section className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-2xl bg-brand-900 px-7 py-5.5 text-white">
          <div className="min-w-0 flex-[1_1_360px]">
            <h2 className="text-lg font-semibold">승인을 기다리는 발주 {drafts.length}건</h2>
            <p className="mt-1 text-sm leading-relaxed text-brand-200">
              {draftSummary} 승인 전에 수량과 발송 설정을 확인하세요.
            </p>
          </div>
          <Link
            href={drafts.length === 1 ? `/orders/${drafts[0].id}` : "/orders"}
            className="inline-flex min-h-11 items-center rounded-[10px] bg-white px-5 text-[15px] font-semibold text-brand-900 transition hover:bg-brand-100"
          >
            발주안 검토
          </Link>
        </section>
      )}

      {noSupplier.length > 0 && (
        <p className="rounded-xl bg-low-50 px-5 py-3.5 text-sm leading-relaxed text-low-800">
          거래처가 지정되지 않은 품목 {noSupplier.length}개는 발주안이 자동으로 만들어지지 않습니다.{" "}
          <Link href="/items" className="font-semibold underline underline-offset-2">
            품목에서 거래처 지정
          </Link>
        </p>
      )}

      <div className="flex flex-wrap gap-8">
        <section id="expiry" className="min-w-0 flex-[1_1_420px] scroll-mt-32">
          <h2 className="mb-3 text-lg font-semibold">만료 및 {clinic.expiry_alert_days}일 이내 만료 예정 재고</h2>
          {!lots?.length ? (
            <Empty>앞으로 {clinic.expiry_alert_days}일 안에 유효기간이 끝나는 재고가 없습니다.</Empty>
          ) : (
            <ul className="rounded-2xl bg-white py-1">
              {lots.map((l, idx) => {
                const it = l.items as unknown as { name: string; spec: string | null; unit: string };
                const exp = l.expiry_date as string;
                const d = daysUntil(exp);
                const tone =
                  d < 0
                    ? "bg-low-100 text-low-800"
                    : d <= 30
                      ? "bg-low-50 text-low-800"
                      : "bg-measure-50 text-measure-700";
                return (
                  <li
                    key={l.id}
                    className={`flex items-center justify-between gap-3 px-6 py-3.5 ${idx ? "border-t border-brand-100" : ""}`}
                  >
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold">
                        {it.name} <span className="font-normal text-brand-500">{it.spec}</span>
                      </div>
                      <div className="text-[13px] text-brand-500">
                        {l.lot_no ? `로트 ${l.lot_no}, ` : ""}
                        {l.quantity}
                        {it.unit}, {fmtMonthDay(exp)}까지
                      </div>
                    </div>
                    <span className={`badge shrink-0 ${tone}`}>
                      {d < 0 ? `${-d}일 지남` : d === 0 ? "오늘까지" : `${d}일 남음`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="min-w-0 flex-[1_1_420px]">
          <h2 className="mb-3 text-lg font-semibold">진행 중인 발주</h2>
          {!orders?.length ? (
            <Empty>진행 중인 발주가 없습니다. 실사를 하면 부족한 품목으로 발주안이 만들어집니다.</Empty>
          ) : (
            <ul className="rounded-2xl bg-white py-1">
              {orders.map((o, idx) => {
                const s = supplierOf(o);
                return (
                  <li key={o.id} className={idx ? "border-t border-brand-100" : ""}>
                    <Link
                      href={`/orders/${o.id}`}
                      className="flex items-center justify-between gap-3 px-6 py-3.5 transition hover:bg-brand-50"
                    >
                      <span className="min-w-0">
                        <span className="block text-[15px] font-semibold">
                          {s?.company} {s?.rep_name && <span className="font-normal text-brand-500">{s.rep_name}</span>}
                        </span>
                        <span className="block text-[13px] text-brand-500">
                          품목 {(o.order_lines as unknown[]).length}개, {fmtMonthDay(o.created_at)} 요청
                        </span>
                      </span>
                      <span className={`shrink-0 ${ORDER_STATUS[o.status].className}`}>{ORDER_STATUS[o.status].label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl bg-white px-6 py-8 text-center text-sm text-brand-500">{children}</p>;
}
