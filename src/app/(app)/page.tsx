import Link from "next/link";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, daysUntil, fmtDate, todayKST } from "@/lib/format";

export default async function Dashboard() {
  const { supabase, clinic } = await getContext();

  const today = todayKST();
  const limit = todayKST(clinic.expiry_alert_days);

  const [{ data: items }, { data: lots }, { data: orders }, { data: lastCount }] = await Promise.all([
    supabase
      .from("item_stock")
      .select("id, name, spec, unit, usable, expired, on_order, safety_stock, supplier_id")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("name"),
    supabase
      .from("stock_lots")
      .select("id, quantity, expiry_date, lot_no, items(name, spec, unit)")
      .eq("clinic_id", clinic.id)
      .gt("quantity", 0)
      .not("expiry_date", "is", null)
      .lte("expiry_date", limit)
      .order("expiry_date"),
    supabase
      .from("orders")
      .select("id, status, created_at, suppliers(company)")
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

  // 유효기간 지난 재고는 제외한 '사용 가능' 수량 기준
  const low = (items ?? []).filter((i) => i.usable < i.safety_stock);
  const noSupplier = (items ?? []).filter((i) => !i.supplier_id);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="등록 품목" value={items?.length ?? 0} />
        <Stat label="재고 부족" value={low.length} warn={low.length > 0} />
        <Stat label={`유효기간 ${clinic.expiry_alert_days}일 이내`} value={lots?.length ?? 0} warn={!!lots?.length} />
        <Stat label="진행 중 발주" value={orders?.length ?? 0} />
      </div>

      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          마지막 실사: <b>{lastCount ? fmtDate(lastCount.counted_at) : "없음"}</b>
        </div>
        <Link href="/count" className="btn">
          재고 실사하기
        </Link>
      </div>

      {noSupplier.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          거래처가 지정되지 않은 품목이 {noSupplier.length}개 있습니다. 이 품목들은 발주안이 자동으로 만들어지지 않습니다.{" "}
          <Link href="/items" className="underline">
            품목 관리
          </Link>
        </div>
      )}

      <section className="card">
        <h2 className="mb-3 font-semibold">재고 부족 품목</h2>
        {low.length === 0 ? (
          <Empty>안전재고 미만 품목이 없습니다.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">품목</th>
                  <th className="th">사용 가능</th>
                  <th className="th">안전재고</th>
                  <th className="th">발주 중</th>
                </tr>
              </thead>
              <tbody>
                {low.map((i) => (
                  <tr key={i.id}>
                    <td className="td">
                      {i.name} <span className="text-zinc-400">{i.spec}</span>
                    </td>
                    <td className="td font-semibold text-red-600">
                      {i.usable} {i.unit}
                      {i.expired > 0 && (
                        <div className="text-xs font-normal text-zinc-500">만료 {i.expired} 제외</div>
                      )}
                    </td>
                    <td className="td">{i.safety_stock}</td>
                    <td className="td">{i.on_order > 0 ? `${i.on_order} ${i.unit}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">유효기간 임박 / 경과</h2>
        {!lots?.length ? (
          <Empty>임박한 재고가 없습니다.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">품목</th>
                  <th className="th">유효기간</th>
                  <th className="th">남은 일수</th>
                  <th className="th">수량</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => {
                  const it = l.items as unknown as { name: string; spec: string | null; unit: string };
                  const exp = l.expiry_date as string;
                  const d = daysUntil(exp);
                  const expired = exp < today;
                  return (
                    <tr key={l.id}>
                      <td className="td">
                        {it.name} <span className="text-zinc-400">{it.spec}</span>
                        {l.lot_no && <span className="ml-1 text-xs text-zinc-400">LOT {l.lot_no}</span>}
                      </td>
                      <td className="td">{exp}</td>
                      <td
                        className={`td font-semibold ${
                          expired ? "text-red-600" : d <= 30 ? "text-orange-600" : "text-amber-600"
                        }`}
                      >
                        {expired ? `${-d}일 경과` : `D-${d}`}
                      </td>
                      <td className="td">
                        {l.quantity} {it.unit}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">진행 중 발주</h2>
        {!orders?.length ? (
          <Empty>진행 중인 발주가 없습니다.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {orders.map((o) => (
              <li key={o.id} className="flex items-center justify-between py-2 text-sm">
                <Link href={`/orders/${o.id}`} className="hover:underline">
                  {(o.suppliers as unknown as { company: string } | null)?.company} · {fmtDate(o.created_at)}
                </Link>
                <span className={`rounded px-2 py-0.5 text-xs ${ORDER_STATUS[o.status].className}`}>
                  {ORDER_STATUS[o.status].label}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="card">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${warn ? "text-red-600" : ""}`}>{value}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-zinc-400">{children}</p>;
}
