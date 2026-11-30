"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/format";

export async function createClinic(_: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "병원명을 입력해 주세요." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_clinic", {
    p_name: name,
    p_business_no: String(formData.get("business_no") ?? "").trim(),
    p_phone: normalizePhone(String(formData.get("phone") ?? "")),
    p_display_name: String(formData.get("display_name") ?? "").trim(),
  });
  if (error) return { error: error.message };
  redirect("/");
}
