"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { contactError, isEmail, isPreferredChannel } from "@/lib/delivery/channels";
import { normalizePhone } from "@/lib/format";

export type FormState = { error?: string; ok?: number };

export async function saveSupplier(_: FormState, formData: FormData): Promise<FormState> {
  const { supabase, clinic } = await getContext();
  const id = String(formData.get("id") ?? "");
  const company = String(formData.get("company") ?? "").trim();
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  if (!company) return { error: "회사명을 입력해 주세요." };
  const email = String(formData.get("email") ?? "").trim();
  const preferred = String(formData.get("preferred_channel") ?? "");
  if (String(formData.get("phone") ?? "").trim() && (phone.length < 9 || phone.length > 12)) {
    return { error: "휴대폰 번호를 확인해 주세요." };
  }
  if (email && !isEmail(email)) return { error: "이메일 주소를 확인해 주세요." };
  if (!isPreferredChannel(preferred)) return { error: "선호 발송 방식을 선택해 주세요." };
  const mismatch = contactError(preferred, { phone: phone || null, email: email || null });
  if (mismatch) return { error: mismatch };

  const row = {
    clinic_id: clinic.id,
    company,
    rep_name: String(formData.get("rep_name") ?? "").trim() || null,
    phone: phone || null,
    email: email || null,
    preferred_channel: preferred,
    memo: String(formData.get("memo") ?? "").trim() || null,
  };
  const { data, error } = id
    ? await supabase.from("suppliers").update(row).eq("id", id).eq("clinic_id", clinic.id).select("id")
    : await supabase.from("suppliers").insert(row).select("id");
  if (error) return { error: "거래처를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요." };
  if (!data.length) return { error: "거래처를 찾을 수 없습니다. 새로고침해 주세요." };
  revalidatePath("/suppliers");
  return { ok: Date.now() };
}

export async function setSupplierActive(id: string, active: boolean): Promise<{ error?: string }> {
  const { supabase, clinic } = await getContext();
  const { data, error } = await supabase
    .from("suppliers").update({ active }).eq("id", id).eq("clinic_id", clinic.id).select("id");
  if (error || !data.length) return { error: "거래처 상태를 바꾸지 못했습니다. 새로고침 후 다시 시도해 주세요." };
  revalidatePath("/suppliers");
  return {};
}
