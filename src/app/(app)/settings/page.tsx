import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { normalizePhone } from "@/lib/format";
import { CHANNEL_LABEL, CHANNELS } from "@/lib/delivery/channels";
import { isEmailConfigured } from "@/lib/delivery/email";
import { mockMode } from "@/lib/delivery/mock";
import { siteUrl } from "@/lib/delivery/order-message";
import { isKakaoConfigured } from "@/lib/notify";

async function saveClinic(formData: FormData) {
  "use server";
  const { supabase, clinic } = await getContext();
  const days = Number(formData.get("expiry_alert_days"));
  await supabase
    .from("clinics")
    .update({
      name: String(formData.get("name") ?? "").trim() || clinic.name,
      business_no: String(formData.get("business_no") ?? "").trim() || null,
      phone: normalizePhone(String(formData.get("phone") ?? "")) || null,
      expiry_alert_days: Number.isInteger(days) && days > 0 && days <= 365 ? days : clinic.expiry_alert_days,
    })
    .eq("id", clinic.id);
  revalidatePath("/", "layout");
}

export default async function SettingsPage() {
  const { clinic } = await getContext();
  const configured = { alimtalk: isKakaoConfigured(), email: isEmailConfigured() };
  return (
    <div className="space-y-6">
      <h1 className="page-title">설정</h1>
      <form action={saveClinic} className="card grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">병원명 (주문 메시지에 표시)</label>
          <input name="name" defaultValue={clinic.name} required className="input" />
        </div>
        <div>
          <label className="label">사업자등록번호</label>
          <input name="business_no" defaultValue={clinic.business_no ?? ""} className="input" />
        </div>
        <div>
          <label className="label">병원 연락처 (거래처가 회신할 번호)</label>
          <input name="phone" defaultValue={clinic.phone ?? ""} className="input" />
        </div>
        <div>
          <label className="label">유효기간 임박 기준 (일)</label>
          <input name="expiry_alert_days" type="number" min={1} max={365} defaultValue={clinic.expiry_alert_days} className="input" />
        </div>
        <div className="sm:col-span-2">
          <button className="btn">저장</button>
        </div>
      </form>
      <section className="card text-sm">
        <h2 className="mb-2 font-semibold">발주 전달 방법</h2>
        <ul className="divide-y divide-brand-100">
          {CHANNELS.map((c) => (
            <li key={c} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="w-28 font-medium">{CHANNEL_LABEL[c]}</span>
              {mockMode(c) ? (
                <span className="text-low-700">모의 발송 — 개발용이라 실제로는 보내지 않습니다.</span>
              ) : configured[c] ? (
                <span className="text-emerald-700">설정값 있음 — 승인할 때 선택하면 발송을 요청합니다.</span>
              ) : (
                <span className="text-low-700">설정 전 — 기록만 남고 발송되지 않습니다.</span>
              )}
            </li>
          ))}
        </ul>
        {!siteUrl() && (
          <p className="mt-2 text-low-700">확인 링크의 사이트 주소가 설정되지 않아 발주를 승인할 수 없습니다.</p>
        )}
        <p className="mt-2 text-xs text-brand-500">
          설정 여부만 표시하며 실제 도착을 보장하지 않습니다. 설정과 관계없이 메시지를 복사해 직접 보낼 수 있습니다.
        </p>
      </section>
    </div>
  );
}
