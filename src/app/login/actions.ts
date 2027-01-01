"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type AuthState = { error?: string; message?: string };

export async function signIn(_: AuthState, formData: FormData): Promise<AuthState> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email") ?? "").trim(),
    password: String(formData.get("password") ?? ""),
  });
  if (error) return { error: "이메일 또는 비밀번호가 올바르지 않습니다." };
  redirect("/");
}

export async function signUp(_: AuthState, formData: FormData): Promise<AuthState> {
  const password = String(formData.get("password") ?? "");
  if (password.length < 8) return { error: "비밀번호는 8자 이상이어야 합니다." };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email") ?? "").trim(),
    password,
  });
  if (error) {
    if (error.code === "user_already_exists") return { error: "이미 가입된 이메일입니다. 로그인해 주세요." };
    if (error.code === "email_address_invalid") return { error: "이메일 주소를 확인해 주세요." };
    if (error.code === "weak_password") return { error: "더 안전한 비밀번호를 입력해 주세요." };
    if (error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit")
      return { error: "가입 요청이 많습니다. 잠시 후 다시 시도해 주세요." };
    return { error: "가입하지 못했습니다. 잠시 후 다시 시도해 주세요." };
  }
  // 세션이 없으면 가입이 끝난 것이 아니다 (운영 인증 설정에서 이메일 확인이 켜진 경우).
  if (!data.session) return { error: "가입 후 자동 로그인이 되지 않았습니다. 고객센터에 문의해 주세요." };
  redirect("/onboarding");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
