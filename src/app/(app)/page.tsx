import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ClipboardList,
  Package,
  PackageX,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { getContext } from "@/lib/context";
import { ORDER_STATUS, daysUntil, fmtDate, todayKST } from "@/lib/format";

export default async function Dashboard() {
  const { supabase, clinic, displayName } = await getContext();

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

  // 유효기간 지난 재고는 제외한 '사용 가능' 수량 기준
  const low = (items ?? []).filter((i) => i.usable < i.safety_stock);
  const noSupplier = (items ?? []).filter((i) => !i.supplier_id);
  const expiredLots = (lots ?? []).filter((l) => (l.expiry_date as string) < today);
  const drafts = (orders ?? []).filter((o) => o.status === "draft");
  const daysSinceCount = lastCount ? -daysUntil(lastCount.counted_at.slice(0, 10)) : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">안녕하세요{displayName ? `, ${displayName}님` : ""}</h1>
        <p className="page-desc">{clinic.name}의 오늘 재고 현황입니다.</p>
      </div>

      {drafts.length > 0 && (
        <Link
          href="/orders"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 transition hover:bg-amber-100/70"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400/90 text-amber-950">
              <ShoppingCart className="h-4.5 w-4.5" />
            </span>
            <span>
              <span className="block font-semibold text-amber-950">승인을 기다리는 발주 {drafts.length}건</span>
              <span className="block text-sm text-amber-800">확인 후 승인하면 거래처로 카톡이 발송됩니다.</span>
            </span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0 text-amber-700" />
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat href="/items" icon={Package} label="등록 품목" value={items?.length ?? 0} unit="개" />
        <Stat href="#low" icon={PackageX} label="재고 부족" value={low.length} unit="개" tone={low.length ? "danger" : "ok"} />
        <Stat
          href="#expiry"
          icon={CalendarClock}
          label={`유효기간 ${clinic.expiry_alert_days}일 이내`}
          value={lots?.length ?? 0}
          unit="건"
          tone={expiredLots.length ? "danger" : lots?.length ? "warn" : "ok"}
        />
        <Stat href="/orders" icon={Truck} label="진행 중 발주" value={orders?.length ?? 0} unit="건" />
      </div>

      <div className="relative overflow-hidden rounded-xl bg-brand-800 px-6 py-5 text-white">
        <div className="pointer-events-none absolute -top-16 -right-10 h-48 w-48 rounded-full bg-brand-600/50 blur-2xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <ClipboardList className="h-5 w-5 text-accent-300" />
            </span>
            <div>
              <p className="text-sm text-brand-200">마지막 실사</p>
              <p className="text-lg font-semibold">
                {lastCount ? fmtDate(lastCount.counted_at) : "아직 실사 기록이 없어요"}
                {daysSinceCount !== null && (
                  <span className="ml-2 text-sm font-normal text-brand-200">
                    {daysSinceCount === 0 ? "오늘" : `${daysSinceCount}일 전`}
                  </span>
                )}
              </p>
            </div>
          </div>
          <Link
            href="/count"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-900 transition hover:bg-brand-50"
          >
            재고 실사하기 <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {noSupplier.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            거래처가 지정되지 않은 품목이 {noSupplier.length}개 있습니다. 이 품목들은 발주안이 자동으로 만들어지지 않습니다.{" "}
            <Link href="/items" className="font-medium underline">
              품목 관리
            </Link>
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section id="low" className="card scroll-mt-32">
          <h2 className="card-title">
            <PackageX className="h-4.5 w-4.5 text-red-500" /> 재고 부족 품목
          </h2>
          {low.length === 0 ? (
            <Empty>안전재고 미만 품목이 없습니다.</Empty>
          ) : (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full min-w-[420px]">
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
                      <td className="td font-medium">
                        {i.name} <span className="font-normal text-zinc-400">{i.spec}</span>
                      </td>
                      <td className="td font-semibold whitespace-nowrap text-red-600">
                        {i.usable} {i.unit}
                        {i.expired > 0 && (
                          <div className="text-xs font-normal text-zinc-500">만료 {i.expired} 제외</div>
                        )}
                      </td>
                      <td className="td">{i.safety_stock}</td>
                      <td className="td whitespace-nowrap">
                        {i.on_order > 0 ? (
                          <span className="badge bg-blue-50 text-blue-700">
                            {i.on_order} {i.unit}
                          </span>
                        ) : (
                          <span className="text-zinc-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section id="expiry" className="card scroll-mt-32">
          <h2 className="card-title">
            <CalendarClock className="h-4.5 w-4.5 text-amber-500" /> 유효기간 임박 / 경과
          </h2>
          {!lots?.length ? (
            <Empty>임박한 재고가 없습니다.</Empty>
          ) : (
            <ul className="space-y-2">
              {lots.map((l) => {
                const it = l.items as unknown as { name: string; spec: string | null; unit: string };
                const exp = l.expiry_date as string;
                const d = daysUntil(exp);
                const expired = exp < today;
                const tone = expired
                  ? "bg-red-50 text-red-700 ring-red-200"
                  : d <= 30
                    ? "bg-orange-50 text-orange-700 ring-orange-200"
                    : "bg-amber-50 text-amber-700 ring-amber-200";
                return (
                  <li key={l.id} className="flex items-center justify-between gap-3 rounded-lg border border-zinc-100 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {it.name} <span className="font-normal text-zinc-400">{it.spec}</span>
                      </div>
                      <div className="text-xs text-zinc-500">
                        {exp}
                        {l.lot_no && ` · LOT ${l.lot_no}`} · {l.quantity}
                        {it.unit}
                      </div>
                    </div>
                    <span className={`badge shrink-0 ring-1 ${tone}`}>{expired ? `${-d}일 경과` : `D-${d}`}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <h2 className="card-title">
          <Truck className="h-4.5 w-4.5 text-brand-600" /> 진행 중 발주
        </h2>
        {!orders?.length ? (
          <Empty>진행 중인 발주가 없습니다.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {orders.map((o) => {
              const s = o.suppliers as unknown as { company: string; rep_name: string | null } | null;
              return (
                <li key={o.id}>
                  <Link
                    href={`/orders/${o.id}`}
                    className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition hover:bg-zinc-50"
                  >
                    <span>
                      <span className="block text-sm font-medium">
                        {s?.company}
                        {s?.rep_name && <span className="font-normal text-zinc-500"> · {s.rep_name}</span>}
                      </span>
                      <span className="block text-xs text-zinc-500">
                        품목 {(o.order_lines as unknown[]).length}개 · {fmtDate(o.created_at)}
                      </span>
                    </span>
                    <span className={ORDER_STATUS[o.status].className}>{ORDER_STATUS[o.status].label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const TONES = {
  default: { icon: "bg-brand-50 text-brand-700", value: "text-zinc-900" },
  ok: { icon: "bg-brand-50 text-brand-700", value: "text-zinc-900" },
  warn: { icon: "bg-amber-50 text-amber-600", value: "text-amber-600" },
  danger: { icon: "bg-red-50 text-red-600", value: "text-red-600" },
};

function Stat({
  href,
  icon: Icon,
  label,
  value,
  unit,
  tone = "default",
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  unit: string;
  tone?: keyof typeof TONES;
}) {
  const t = TONES[tone];
  return (
    <Link href={href} className="card group flex flex-col gap-3 transition hover:border-brand-200 hover:shadow-md">
      <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${t.icon}`}>
        <Icon className="h-4.5 w-4.5" />
      </span>
      <span>
        <span className="block text-xs text-zinc-500">{label}</span>
        <span className={`mt-0.5 block text-2xl font-bold tracking-tight ${t.value}`}>
          {value}
          <span className="ml-0.5 text-sm font-medium text-zinc-400">{unit}</span>
        </span>
      </span>
    </Link>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-zinc-50 px-4 py-6 text-center text-sm text-zinc-400">{children}</p>;
}
