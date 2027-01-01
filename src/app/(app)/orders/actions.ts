"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/context";
import {
  availableChannels, CHANNEL_LABEL, CHANNELS, type Channel, type Contacts,
} from "@/lib/delivery/channels";
import { orderRequestEmail, sendEmail } from "@/lib/delivery/email";
import { buildOrderMessage, siteUrl, type MessageLine } from "@/lib/delivery/order-message";
import type { SendResult } from "@/lib/delivery/types";
import { sendAlimtalk } from "@/lib/notify";

export async function generateDrafts() {
  const { supabase, clinic } = await getContext();
  const { error } = await supabase.rpc("generate_order_drafts", { p_clinic: clinic.id });
  if (error) redirect("/orders?generation=failed");
  revalidatePath("/", "layout");
}

/** 고른 품목을 거래처별 발주안에 담고 검토 화면으로 보낸다. 승인과 발송은 하지 않는다. */
export async function createDrafts(lines: { item_id: string; quantity: number }[]): Promise<{ error: string }> {
  const { supabase, clinic } = await getContext();
  if (!Array.isArray(lines) || !lines.every((l) => Number.isInteger(l.quantity) && l.quantity > 0))
    return { error: "발주 수량은 1 이상의 정수로 입력해 주세요." };
  const { data, error } = await supabase.rpc("create_order_drafts", { p_clinic: clinic.id, p_lines: lines });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  const ids = data as string[];
  redirect(ids.length === 1 ? `/orders/${ids[0]}` : "/orders");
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

export async function approveOrder(orderId: string, lines: LineInput[], note: string, channels: Channel[]) {
  if (!siteUrl()) return { error: "발주 확인용 사이트 주소가 설정되지 않았습니다." };
  const selected = CHANNELS.filter((c) => Array.isArray(channels) && channels.includes(c));
  if (selected.length > 0) {
    // 승인한 뒤에야 연락처가 없다는 걸 알게 되지 않도록 먼저 확인한다.
    const { supabase, clinic } = await getContext();
    const { data: order, error } = await supabase
      .from("orders")
      .select("suppliers(phone, email)")
      .eq("id", orderId)
      .eq("clinic_id", clinic.id)
      .maybeSingle();
    if (error || !order) return { error: "발주를 확인하지 못했습니다." };
    const usable = availableChannels(order.suppliers as unknown as Contacts);
    const missing = selected.find((c) => !usable.includes(c));
    if (missing) return { error: `거래처에 ${CHANNEL_LABEL[missing]} 연락처가 없습니다. 새로고침 후 다시 선택해 주세요.` };
  }
  const draft = await persistDraft(orderId, lines, note, true);
  if (draft.error) return draft;
  // 채널끼리 독립적이다. 한쪽이 실패해도 승인과 다른 쪽 결과는 그대로 남는다.
  const results = await Promise.all(
    selected.map(async (c) => ({ channel: c, ...(await deliver(orderId, c, null, false)) })),
  );
  revalidatePath("/", "layout");
  const problems = results.filter((r) => r.status !== "sent").map((r) => `${CHANNEL_LABEL[r.channel]}: ${r.error}`);
  return problems.length ? { ok: true, warning: problems.join(" / ") } : { ok: true };
}

/** 채널 하나로 한 번 발송한다. previous 는 담당자가 화면에서 본 그 채널의 마지막 시도. */
async function deliver(orderId: string, channel: Channel, previous: string | null, resend: boolean): Promise<SendResult> {
  const site = siteUrl();
  if (!site) return { status: "failed", error: "발주 확인용 사이트 주소가 설정되지 않았습니다." };
  const { supabase, clinic } = await getContext();
  const { data: order, error } = await supabase
    .from("orders")
    .select("id, note, confirm_token, suppliers(phone, email), order_lines(quantity, received_quantity, items(name, spec, unit))")
    .eq("id", orderId)
    .eq("clinic_id", clinic.id)
    .eq("status", "sent")
    .maybeSingle();
  if (error) return { status: "failed", error: "발주 상태를 확인하지 못했습니다." };
  if (!order) return { status: "failed", error: "거래처 확인 전의 승인된 발주만 보낼 수 있습니다." };

  if (order.order_lines.some((l) => (l.received_quantity ?? 0) > 0))
    return { status: "failed", error: "입고를 시작한 발주는 다시 보낼 수 없습니다. 거래처에 직접 연락해 주세요." };

  const contacts = order.suppliers as unknown as Contacts;
  const to = channel === "email" ? contacts.email : contacts.phone;
  if (!to) return { status: "failed", error: `거래처에 ${CHANNEL_LABEL[channel]} 연락처가 없습니다.` };
  const msg = buildOrderMessage({
    site, clinic, token: order.confirm_token, note: order.note, lines: order.order_lines as unknown as MessageLine[],
  });

  const { data: attempt, error: claimError } = await supabase.rpc("claim_order_delivery", {
    p_order: orderId, p_channel: channel, p_previous: previous, p_recipient: to, p_body: msg.body, p_resend: resend,
  });
  if (claimError || !attempt) return { status: "failed", error: claimError?.message ?? "발송을 시작하지 못했습니다." };
  const result =
    channel === "email"
      ? await sendEmail({ to, ...orderRequestEmail({ ...msg, text: msg.body }) }, attempt)
      : await sendAlimtalk({
          to, templateId: process.env.SOLAPI_TEMPLATE_ORDER ?? "", variables: msg.variables, attemptId: attempt,
        });
  const { error: saveError } = await supabase.rpc("finish_order_delivery", {
    p_attempt: attempt, p_status: result.status, p_error: result.error ?? null, p_provider_ref: result.ref ?? null,
  });
  if (saveError) return { status: "pending", error: "처리 결과 저장 실패. 발송사의 발송 내역을 확인하세요." };
  return result;
}

export async function resendOrder(orderId: string, channel: Channel, previous: string | null, resend: boolean) {
  if (!CHANNELS.includes(channel)) return { error: "발송 방식을 확인해 주세요." };
  const result = await deliver(orderId, channel, previous, resend === true);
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
