import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fmtDateTime, formatPhone } from "@/lib/format";
import { CheckCircle2, MessageSquareText, Package, Phone } from "lucide-react";
import { Logo } from "@/components/logo";
import { BRAND } from "@/lib/brand";
import { ConfirmButton } from "./confirm-button";

type PublicOrder = {
  status: string;
  clinic_name: string;
  clinic_phone: string | null;
  sent_at: string | null;
  confirmed_at: string | null;
  note: string | null;
  lines: { name: string; spec: string | null; unit: string; quantity: number }[];
};

// 링크 미리보기에는 병원명이나 품목이 나오지 않는다. referrer 는 주소의 토큰이 밖으로 나가지 않게 한다.
export const metadata: Metadata = {
  title: "발주 요청",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

// 거래처가 카톡·이메일 링크로 여는 공개 페이지. 로그인 불필요.
// 열람만으로는 아무것도 바뀌지 않으며, 확인은 버튼을 눌렀을 때만 기록된다.
export default async function SupplierOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_order_by_token", { p_token: token });
  if (error) return <main className="card mx-auto mt-10 max-w-lg" role="alert">발주서를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</main>;
  const order = data as PublicOrder | null;
  if (!order) return <main className="card mx-auto mt-10 max-w-lg">만료되었거나 사용할 수 없는 발주 링크입니다. 발주처에 문의하세요.</main>;

  const phone = formatPhone(order.clinic_phone);

  return (
    <div className="min-h-screen">
      <header className="bg-brand-900 px-4 pt-5 pb-16 text-white">
        <div className="mx-auto max-w-lg">
          <Logo tone="light" size={26} />
          <p className="mt-6 text-sm text-brand-200">발주 요청이 도착했습니다</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{order.clinic_name}</h1>
          <p className="mt-1 text-sm text-brand-200">
            요청 {fmtDateTime(order.sent_at)}
          </p>
        </div>
      </header>

      <main className="mx-auto -mt-10 max-w-lg space-y-4 px-4 pb-10">
        <section className="card">
          <h2 className="card-title">
            <Package className="h-4.5 w-4.5 text-brand-600" /> 주문 품목
            <span className="ml-auto text-xs font-normal text-brand-500">{order.lines.length}개 품목</span>
          </h2>
          <ul className="divide-y divide-brand-100">
            {order.lines.map((l, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="font-medium">
                    {l.name} <span className="font-normal text-brand-500">{l.spec}</span>
                  </div>
                </div>
                <div className="shrink-0 rounded-lg bg-brand-50 px-3 py-1 text-lg font-bold text-brand-800">
                  {l.quantity}
                  <span className="ml-0.5 text-sm font-medium">{l.unit}</span>
                </div>
              </li>
            ))}
          </ul>
          {order.note && (
            <p className="mt-3 flex gap-2 rounded-lg bg-low-50 px-3 py-2.5 text-sm text-low-800">
              <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-low-700" />
              {order.note}
            </p>
          )}
        </section>

        {order.status === "sent" && <ConfirmButton token={token} />}
        {order.status === "confirmed" && (
          <p className="flex items-center justify-center gap-2 rounded-xl bg-brand-50 px-4 py-4 font-medium text-brand-800 ring-1 ring-brand-200">
            <CheckCircle2 className="h-5 w-5" /> 주문을 확인했습니다 · {fmtDateTime(order.confirmed_at)}
          </p>
        )}
        {order.status === "received" && (
          <p className="rounded-xl bg-brand-100 px-4 py-4 text-center text-brand-600">병원에서 입고 완료한 주문입니다.</p>
        )}
        {order.status === "cancelled" && (
          <p className="rounded-xl bg-red-50 px-4 py-4 text-center text-red-700">병원에서 취소한 주문입니다.</p>
        )}

        {phone && (
          <a href={`tel:${order.clinic_phone}`} className="btn-outline w-full py-3">
            <Phone className="h-4 w-4" /> 병원에 전화하기 ({phone})
          </a>
        )}
        <p className="pt-2 text-center text-xs text-brand-500">{BRAND.name} · {BRAND.tagline}</p>
      </main>
    </div>
  );
}
