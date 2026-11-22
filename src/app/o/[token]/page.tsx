import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fmtDateTime } from "@/lib/format";
import { ConfirmButton } from "./confirm-button";

type PublicOrder = {
  status: string;
  clinic_name: string;
  clinic_phone: string | null;
  supplier_company: string;
  rep_name: string | null;
  sent_at: string | null;
  confirmed_at: string | null;
  note: string | null;
  lines: { name: string; spec: string | null; unit: string; manufacturer: string | null; quantity: number }[];
};

export const metadata = { title: "주문 요청 · 아이솔", robots: { index: false } };

// 거래처(영업사원)가 카톡 링크로 여는 공개 페이지. 로그인 불필요.
export default async function SupplierOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_order_by_token", { p_token: token });
  const order = data as PublicOrder | null;
  if (!order) notFound();

  const phone = order.clinic_phone?.replace(/^(\d{2,3})(\d{3,4})(\d{4})$/, "$1-$2-$3");

  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 py-8">
      <div>
        <p className="text-sm text-zinc-500">아이솔 주문 요청</p>
        <h1 className="text-2xl font-bold">{order.clinic_name}</h1>
        <p className="text-sm text-zinc-500">
          {order.supplier_company}
          {order.rep_name && ` ${order.rep_name}`} 님께 · {fmtDateTime(order.sent_at)}
        </p>
      </div>

      <section className="card">
        <ul className="divide-y divide-zinc-100">
          {order.lines.map((l, i) => (
            <li key={i} className="flex justify-between py-2">
              <div>
                <div className="font-medium">
                  {l.name} <span className="font-normal text-zinc-400">{l.spec}</span>
                </div>
                {l.manufacturer && <div className="text-xs text-zinc-400">{l.manufacturer}</div>}
              </div>
              <div className="font-semibold">
                {l.quantity} {l.unit}
              </div>
            </li>
          ))}
        </ul>
        {order.note && <p className="mt-3 rounded-md bg-zinc-50 p-2 text-sm">요청사항: {order.note}</p>}
      </section>

      {phone && (
        <a href={`tel:${order.clinic_phone}`} className="btn-outline w-full">
          병원에 전화하기 ({phone})
        </a>
      )}

      {order.status === "sent" && <ConfirmButton token={token} />}
      {order.status === "confirmed" && (
        <p className="card text-center text-emerald-700">✅ 주문을 확인했습니다 ({fmtDateTime(order.confirmed_at)})</p>
      )}
      {order.status === "received" && <p className="card text-center text-zinc-600">병원에서 입고 완료한 주문입니다.</p>}
      {order.status === "cancelled" && <p className="card text-center text-red-600">병원에서 취소한 주문입니다.</p>}
    </main>
  );
}
