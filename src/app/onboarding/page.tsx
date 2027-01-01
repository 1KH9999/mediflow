import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./onboarding-form";

export const metadata = { title: "병원 정보 등록" };

// 이미 병원이 있는 사용자가 새로고침하거나 뒤로 와도 다시 등록하지 않게 홈으로 보낸다.
export default async function OnboardingPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { data: member } = await supabase
    .from("clinic_members")
    .select("clinic_id")
    .eq("user_id", data.user.id)
    .limit(1)
    .maybeSingle();
  if (member) redirect("/");
  return <OnboardingForm />;
}
