"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/format";

export type OnboardingState = {
  error?: string;
  values?: { name: string; business_no: string; phone: string; display_name: string };
};

export async function createClinic(_: OnboardingState, formData: FormData): Promise<OnboardingState> {
  const text = (key: string) => String(formData.get(key) ?? "").trim();
  const values = {
    name: text("name"),
    business_no: text("business_no"),
    phone: text("phone"),
    display_name: text("display_name"),
  };
  if (!values.name) return { error: "병원명을 입력해 주세요.", values };
  const supabase = await createClient();
  // 중복 제출은 DB 함수가 사용자 단위로 막고 기존 병원을 돌려준다.
  const { error } = await supabase.rpc("create_clinic", {
    p_name: values.name,
    p_business_no: values.business_no,
    p_phone: normalizePhone(values.phone),
    p_display_name: values.display_name,
  });
  if (error) return { error: error.message, values };
  redirect("/");
}
