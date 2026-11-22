"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";

export type CountLine = {
  item_id: string;
  lot_id: string | null;
  expiry_date: string | null;
  lot_no: string | null;
  quantity: number;
};

export async function saveCount(lines: CountLine[], note: string) {
  const { supabase, clinic } = await getContext();
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 0) return { error: "수량은 0 이상의 정수로 입력해 주세요." };
    if (l.expiry_date && !/^\d{4}-\d{2}-\d{2}$/.test(l.expiry_date)) return { error: "유효기간 형식이 올바르지 않습니다." };
  }
  const { data, error } = await supabase.rpc("save_stock_count", {
    p_clinic: clinic.id,
    p_lines: lines,
    p_note: note || null,
  });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { drafted: (data as number) ?? 0 };
}
