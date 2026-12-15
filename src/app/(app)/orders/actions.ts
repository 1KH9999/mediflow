"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/context";
import { orderRequestMessage, sendAlimtalk } from "@/lib/notify";

async function siteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

export async function generateDrafts() {
  const { supabase, clinic } = await getContext();
  await supabase.rpc("generate_order_drafts", { p_clinic: clinic.id });
  revalidatePath("/", "layout");
}

type LineInput = { id: string; quantity: number };

async function saveDraftLines(orderId: string, lines: LineInput[], note: string) {
  const { supabase } = await getContext();
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 0) throw new Error("수량은 0 이상의 정수로 입력해 주세요.");
  }
  for (const l of lines) {
    const q =
      l.quantity === 0
        ? supabase.from("order_lines").delete().eq("id", l.id).eq("order_id", orderId)
        : supabase.from("order_lines").update({ quantity: l.quantity }).eq("id", l.id).eq("order_id", orderId);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }
  const { error } = await supabase
    .from("orders")
    .update({ note: note || null })
    .eq("id", orderId)
    .eq("status", "draft");
  if (error) throw new Error(error.message);
}

export async function saveDraft(orderId: string, lines: LineInput[], note: string) {
  try {
    await saveDraftLines(orderId, lines, note);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath(`/orders/${orderId}`);
  return { ok: true };
}

/** 승인: 수량 저장 → 상태 'sent' → 거래처에 알림톡 발송 */
export async function approveOrder(orderId: string, lines: LineInput[], note: string) {
  const { supabase, user } = await getContext();
  try {
    await saveDraftLines(orderId, lines, note);
  } catch (e) {
    return { error: (e as Error).message };
  }

  const { data: order } = await supabase
    .from("orders")
    .select("id, status, note, confirm_token, suppliers(phone), order_lines(quantity, items(name, spec, unit))")
    .eq("id", orderId)
    .single();
  if (!order || order.status !== "draft") return { error: "승인 대기 상태의 발주가 아닙니다." };
  const lineRows = order.order_lines as unknown as { quantity: number; items: { name: string; spec: string | null; unit: string } }[];
  if (!lineRows.length) return { error: "발주 품목이 없습니다." };

  const { data: updated, error } = await supabase
    .from("orders")
    .update({ status: "sent", sent_at: new Date().toISOString(), approved_by: user.id })
    .eq("id", orderId)
    .eq("status", "draft")
    .select("id");
  if (error) return { error: error.message };
  if (!updated?.length) return { error: "다른 사용자가 이미 처리한 발주입니다." };

  const result = await notifySupplier(orderId);
  revalidatePath("/", "layout");
  if (result.status === "failed") {
    return { warning: `발주는 '발송됨'으로 기록되었지만 카톡 발송에 실패했습니다: ${result.error}. 발주 화면에서 다시 보내거나 메시지를 복사해 직접 보내 주세요.` };
  }
  return { ok: true };
}

/** 거래처에 주문 요청 메시지 발송 + 기록 */
async function notifySupplier(orderId: string) {
  const { supabase, clinic } = await getContext();
  const { data: order, error } = await supabase
    .from("orders")
    .select("id, note, confirm_token, suppliers(phone), order_lines(quantity, items(name, spec, unit))")
    .eq("id", orderId)
    .eq("clinic_id", clinic.id)
    .in("status", ["sent", "confirmed"])
    .maybeSingle();
  if (error) return { status: "failed" as const, error: "발주 상태를 확인하지 못했습니다." };
  if (!order) return { status: "failed" as const, error: "발송 또는 거래처 확인 상태의 발주만 보낼 수 있습니다." };

  const lines = order.order_lines as unknown as { quantity: number; items: { name: string; spec: string | null; unit: string } }[];
  const itemsText =
    lines
      .map((l) => `- ${l.items.name}${l.items.spec ? ` ${l.items.spec}` : ""} ${l.quantity}${l.items.unit}`)
      .join("\n") + (order.note ? `\n요청사항: ${order.note}` : "");
  const link = `${await siteUrl()}/o/${order.confirm_token}`;
  const msg = orderRequestMessage({ clinicName: clinic.name, clinicPhone: clinic.phone ?? "", itemsText, link });
  const to = (order.suppliers as unknown as { phone: string }).phone;

  const result = await sendAlimtalk({
    to,
    templateId: process.env.SOLAPI_TEMPLATE_ORDER ?? "",
    variables: msg.variables,
  });
  await supabase.from("notifications").insert({
    clinic_id: clinic.id,
    order_id: orderId,
    kind: "order_request",
    to_phone: to,
    body: msg.body,
    status: result.status,
    error: result.error ?? null,
  });
  return result;
}

export async function resendOrder(orderId: string) {
  const result = await notifySupplier(orderId);
  revalidatePath(`/orders/${orderId}`);
  return result.status === "failed" ? { error: result.error } : { ok: true };
}

export async function cancelOrder(orderId: string) {
  const { supabase } = await getContext();
  await supabase
    .from("orders")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
    .eq("id", orderId)
    .in("status", ["draft", "sent", "confirmed"]);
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
