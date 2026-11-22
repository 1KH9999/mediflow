"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { normalizePhone } from "@/lib/format";

export type FormState = { error?: string; ok?: number };

export async function saveSupplier(_: FormState, formData: FormData): Promise<FormState> {
  const { supabase, clinic } = await getContext();
  const id = String(formData.get("id") ?? "");
  const company = String(formData.get("company") ?? "").trim();
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  if (!company) return { error: "회사명을 입력해 주세요." };
  if (phone.length < 9) return { error: "연락처(휴대폰 번호)를 확인해 주세요." };

  const row = {
    clinic_id: clinic.id,
    company,
    rep_name: String(formData.get("rep_name") ?? "").trim() || null,
    phone,
    memo: String(formData.get("memo") ?? "").trim() || null,
  };
  const { error } = id
    ? await supabase.from("suppliers").update(row).eq("id", id)
    : await supabase.from("suppliers").insert(row);
  if (error) return { error: error.message };
  revalidatePath("/suppliers");
  return { ok: Date.now() };
}

export async function setSupplierActive(id: string, active: boolean) {
  const { supabase } = await getContext();
  await supabase.from("suppliers").update({ active }).eq("id", id);
  revalidatePath("/suppliers");
}
