"use server";

import { createClient } from "@/lib/supabase/server";

export async function confirmOrder(token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return;
  const supabase = await createClient();
  await supabase.rpc("confirm_order_by_token", { p_token: token });
}
