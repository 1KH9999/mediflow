"use server";


import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/context";
import { orderRequestMessage, sendAlimtalk } from "@/lib/notify";

function siteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  return process.env.NODE_ENV === "development" ? "http://localhost:3000" : null;
}

export async function generateDrafts() {
  const { supabase, clinic } = await getContext();
  const { error } = await supabase.rpc("generate_order_drafts", { p_clinic: clinic.id });
  if (error) redirect("/orders?generation=failed");
  revalidatePath("/", "layout");
}

type LineInput = { id: string; quantity: number };

async function persistDraft(orderId: string, lines: LineInput[], note: string, approve: boolean) {
  const { supabase } = await getContext();
  if (!lines.every(l => Number.isInteger(l.quantity) && l.quantity >= 0)) {
    return { error: "수량은 0 이상의 정수로 입력해 주세요." };
  }
  const { error } = await supabase.rpc("save_order_draft", {
    p_order: orderId, p_lines: lines, p_note: note, p_approve: approve,
  });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function saveDraft(orderId: string, lines: LineInput[], note: string) {
  return persistDraft(orderId, lines, note, false);
}

export async function approveOrder(orderId: string, lines: LineInput[], note: string) {
  if (!siteUrl()) return { error: "발주 확인용 사이트 주소가 설정되지 않았습니다." };
  const draft = await persistDraft(orderId, lines, note, true);
  if (draft.error) return draft;
  const result = await notifySupplier(orderId, null);
  revalidatePath("/", "layout");
  if (result.status !== "sent") return { warning: result.error };
  return { ok: true };
}

async function notifySupplier(orderId: string, previous: string | null) {
  const site = siteUrl();
  if (!site) return { status: "failed", error: "발주 확인용 사이트 주소가 설정되지 않았습니다." };
  const { supabase, clinic } = await getContext();
  const { data: order, error } = await supabase
    .from("orders")
    .select("id, note, confirm_token, suppliers(phone), order_lines(quantity, items(name, spec, unit))")
    .eq("id", orderId)
    .eq("clinic_id", clinic.id)
    .eq("status", "sent")
    .maybeSingle();
  if (error) return { status: "failed" as const, error: "발주 상태를 확인하지 못했습니다." };
  if (!order) return { status: "failed" as const, error: "거래처 확인 전의 승인된 발주만 보낼 수 있습니다." };

  const lines = order.order_lines as unknown as { quantity: number; items: { name: string; spec: string | null; unit: string } }[];
  const itemsText =
    lines
      .map((l) => `- ${l.items.name}${l.items.spec ? ` ${l.items.spec}` : ""} ${l.quantity}${l.items.unit}`)
      .join("\n") + (order.note ? `\n요청사항: ${order.note}` : "");
  const link = `${site}/o/${order.confirm_token}`;
  const msg = orderRequestMessage({ clinicName: clinic.name, clinicPhone: clinic.phone ?? "", itemsText, link });
  const to = (order.suppliers as unknown as { phone: string }).phone;

  const { data: attempt, error: claimError } = await supabase.rpc("claim_order_message", {
    p_order: orderId, p_previous: previous, p_phone: to, p_body: msg.body,
  });
  if (claimError || !attempt) return { status: "failed", error: claimError?.message ?? "발송을 시작하지 못했습니다." };
  const result = await sendAlimtalk({
    to,
    templateId: process.env.SOLAPI_TEMPLATE_ORDER ?? "",
    variables: msg.variables,
  });
  const { error: saveError } = await supabase.rpc("finish_order_message", {
    p_attempt: attempt, p_status: result.status, p_error: result.error ?? null,
  });
  if (saveError) return { status: "pending", error: "처리 결과 저장 실패. 솔라피 발송 내역을 확인하세요." };
  return result;
}

export async function resendOrder(orderId: string, previous: string | null) {
  const result = await notifySupplier(orderId, previous);
  revalidatePath("/orders", "layout");
  return result.status === "sent" ? { ok: true } : { error: result.error ?? "발송 기록을 확인하세요." };
}

export async function cancelOrder(orderId: string) {
  const { supabase } = await getContext();
  const { error } = await supabase.rpc("cancel_order", { p_order: orderId });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  redirect("/orders");
}

export type ReceiveLine = { line_id: string; quantity: number; expiry_date: string | null; lot_no: string | null };

export async function receiveOrder(orderId: string, lines: ReceiveLine[]) {
  const { supabase } = await getContext();
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 0) return { error: "입고 수량은 0 이상의 정수여야 합니다." };
  }
  const { error } = await supabase.rpc("receive_order", { p_order: orderId, p_lines: lines });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}
