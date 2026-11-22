import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Clinic = {
  id: string;
  name: string;
  business_no: string | null;
  phone: string | null;
  expiry_alert_days: number;
};

/** 로그인 사용자와 소속 병원. 없으면 로그인/병원등록으로 이동. */
export const getContext = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: member } = await supabase
    .from("clinic_members")
    .select("role, display_name, clinics(*)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!member?.clinics) redirect("/onboarding");

  return {
    supabase,
    user,
    role: member.role as "owner" | "staff",
    displayName: member.display_name as string | null,
    clinic: member.clinics as unknown as Clinic,
  };
});
