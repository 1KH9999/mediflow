import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { normalizePhone } from "@/lib/format";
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
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">설정</h1>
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
        <h2 className="mb-1 font-semibold">카카오 알림톡</h2>
        {isKakaoConfigured() ? (
          <p className="text-emerald-700">연결됨 — 발주 승인 시 거래처로 알림톡이 발송됩니다.</p>
        ) : (
          <p className="text-amber-700">
            설정 전 — 발주 승인 시 메시지가 기록만 되고 실제 발송되지 않습니다. 메시지를 복사해 직접 보낼 수 있습니다.
          </p>
        )}
      </section>
    </div>
  );
}
