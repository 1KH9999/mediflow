"use server";

import { createClient } from "@/lib/supabase/server";

/** 확인 처리. 이미 확인된 주문을 다시 눌러도 성공으로 답하고, 만료·취소된 링크는 오류로 답한다. */
export async function confirmOrder(token: string): Promise<{ ok: true } | { error: string }> {
  const closed = { error: "만료되었거나 취소된 발주입니다. 병원에 직접 문의해 주세요." };
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/i.test(token)) return closed;
  const supabase = await createClient();
  const { data: confirmed, error } = await supabase.rpc("confirm_order_by_token", { p_token: token });
  if (!error && confirmed === true) return { ok: true };

  // 앞선 요청이 이미 처리됐는지 확인한다.
  const { data: order, error: readError } = await supabase.rpc("get_order_by_token", { p_token: token });
  if (readError || (error && order?.status !== "confirmed")) {
    return { error: "확인을 처리하지 못했습니다. 잠시 후 다시 눌러 주세요." };
  }
  return order?.status === "confirmed" ? { ok: true } : closed;
}
