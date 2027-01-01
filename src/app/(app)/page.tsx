import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, daysUntil, fmtMonthDay, todayKST } from "@/lib/format";
import { generateDrafts } from "./orders/actions";
import { StockAdjust } from "@/components/stock-adjust";

/** 첫 화면에는 급한 것부터 이만큼만 보여주고 나머지는 품목 목록으로 보낸다. */
const TOP = 8;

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

  // 아직 발주하지 않은 품목, 안전재고 대비 많이 모자란 품목 순서
  const low = (items ?? [])
    .filter((i) => i.usable < i.safety_stock)
    .sort((a, b) => Number(a.on_order > 0) - Number(b.on_order > 0) || a.usable / a.safety_stock - b.usable / b.safety_stock);
  const toOrder = low.filter((i) => i.on_order === 0).length;
  const draftable = low.filter((i) => i.on_order === 0 && i.supplier_id).length;
  const missing = (items ?? []).filter((i) => i.safety_stock === 0 || !i.supplier_id).length;
  const expired = (lots ?? []).filter((l) => (l.expiry_date as string) < today).length;
  const failed = !items || !lots || !orders;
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
          <h1 className="page-title">오늘 챙길 재고</h1>
          <p className="page-desc">{fmtMonthDay(today, true)} 기준입니다.</p>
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

      {failed ? (
        <p role="alert" className="card text-sm text-low-700">재고나 발주를 불러오지 못했습니다. 새로고침해 주세요.</p>
      ) : !items.length ? (
        <section className="card py-12 text-center">
          <p className="text-[15px] text-brand-600">아직 등록된 품목이 없어요. 쓰던 엑셀을 올리면 품목과 현재 재고를 한 번에 등록할 수 있습니다.</p>
          <Link href="/items" className="btn mt-4">품목 등록하기</Link>
        </section>
      ) : (
        <>
          <ul className="grid grid-cols-3 gap-2 sm:gap-4">
            <Tile href="#low" label="부족" count={low.length} unit="품목" alert={toOrder > 0}
              note={!low.length ? "모두 충분해요" : toOrder ? `${toOrder}개 발주 필요` : "모두 발주 중"} />
            <Tile href="#expiry" label="만료 임박" count={lots.length} unit="건" alert={expired > 0}
              note={expired ? `${expired}건 기한 지남` : `${clinic.expiry_alert_days}일 이내`} />
            <Tile href={drafts.length === 1 ? `/orders/${drafts[0].id}` : "/orders"} label="승인 대기" count={drafts.length} unit="건" alert={drafts.length > 0}
              note={drafts.length ? "발주안 검토" : "대기 없음"} />
          </ul>

          <section id="low" className="scroll-mt-32">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">부족한 품목</h2>
              <Link href="/items#list" className="link text-sm">전체 품목 {items.length}개 보기</Link>
            </div>
            {draftable > 1 && (
              <form action={generateDrafts} className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button className="btn-outline">부족한 품목 발주안 한꺼번에 만들기</button>
                <span className="text-sm text-brand-600">승인하기 전에는 거래처에 보내지 않습니다.</span>
              </form>
            )}
            {!low.length ? (
              <Empty>안전재고보다 적은 품목이 없습니다.</Empty>
            ) : (
              <ul className="rounded-2xl bg-white py-1">
                {low.slice(0, TOP).map((i, idx) => (
                  <li key={i.id} className={`flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3.5 sm:px-6 ${idx ? "border-t border-brand-100" : ""}`}>
                    <div className="min-w-0 flex-[1_1_200px]">
                      <div className="text-[15px] font-semibold break-words">{i.name} <span className="font-normal text-brand-500">{i.spec}</span></div>
                      {i.expired > 0 && <div className="text-[13px] text-low-700">기한 지난 {i.expired}{i.unit} 제외</div>}
                    </div>
                    <div className="flex-[1_1_180px]">
                      <div className="mb-1.5 text-sm text-brand-500">
                        <strong className="text-base text-low-700">{i.usable}</strong> / {i.safety_stock} {i.unit}
                      </div>
                      <div className="level" role="img" aria-label={`안전재고 ${i.safety_stock}${i.unit} 중 ${i.usable}${i.unit} 남음`}>
                        <div className="h-full rounded-l-[3px] bg-low-500" style={{ width: `${(i.usable / i.safety_stock) * 100}%` }} />
                      </div>
                    </div>
                    <div className="ml-auto flex items-center gap-4">
                      {stockLots && <StockAdjust item={i} lots={stockLots.filter((l) => l.item_id === i.id)} />}
                      {i.on_order > 0 ? (
                        <span className="badge bg-measure-50 text-measure-700">발주 {i.on_order}{i.unit}</span>
                      ) : i.supplier_id ? (
                        <Link href={`/orders/new?item=${i.id}`} className="btn-outline" aria-label={`${i.name} 발주하기`}>발주</Link>
                      ) : (
                        <Link href="/items/standards" className="text-sm text-low-700 underline underline-offset-2">거래처 지정</Link>
                      )}
                    </div>
                  </li>
                ))}
                {low.length > TOP && (
                  <li className="border-t border-brand-100 px-6 py-3.5 text-center">
                    <Link href="/items?filter=low#list" className="link text-sm">부족한 품목 {low.length}개 모두 보기</Link>
                  </li>
                )}
              </ul>
            )}
          </section>
        </>
      )}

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

      {missing > 0 && (
        <p className="rounded-xl bg-low-50 px-5 py-3.5 text-sm leading-relaxed text-low-800">
          안전재고나 거래처가 비어 있는 품목 {missing}개는 부족해도 여기에 나오지 않거나 발주안이 자동으로 만들어지지 않습니다.{" "}
          <Link href="/items/standards" className="font-semibold underline underline-offset-2">
            발주 기준 채우기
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
              {lots.slice(0, TOP).map((l, idx) => {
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
              {lots.length > TOP && (
                <li className="border-t border-brand-100 px-6 py-3.5 text-center">
                  <Link href="/items?filter=expiry#list" className="link text-sm">기한을 확인할 품목 모두 보기</Link>
                </li>
              )}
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

function Tile({ href, label, count, unit, note, alert }: { href: string; label: string; count: number; unit: string; note: string; alert: boolean }) {
  return (
    <li>
      <Link href={href} className="block h-full rounded-2xl bg-white px-3.5 py-4 transition hover:bg-brand-50 sm:px-6 sm:py-5">
        <span className="block text-sm font-medium text-brand-600">{label}</span>
        <span className={`mt-1 block text-[28px] leading-tight font-bold sm:text-[36px] ${alert ? "text-low-700" : "text-brand-900"}`}>
          {count}<span className="ml-0.5 text-sm font-normal text-brand-500">{unit}</span>
        </span>
        <span className="mt-1 block text-[13px] text-brand-500">{note}</span>
      </Link>
    </li>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl bg-white px-6 py-8 text-center text-sm text-brand-500">{children}</p>;
}
