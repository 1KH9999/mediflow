import { BRAND } from "@/lib/brand";
import { formatPhone } from "@/lib/format";
import { isEmail } from "./channels";
import { mockMode, mockSend } from "./mock";
import type { SendResult } from "./types";

/**
 * 발주서 이메일 발송. 발송사를 바꾸려면 EmailProvider 를 구현해 provider() 에서 돌려주면 된다.
 *
 * 필요한 환경변수:
 *  RESEND_API_KEY  – Resend 에서 발급한 API 키
 *  EMAIL_FROM      – Resend 에서 인증한 도메인의 발신 주소 (예: order@example.com)
 * 둘 중 하나라도 없거나 주소 형식이 틀리면 보내지 않고 'skipped' 로 기록한다.
 */

export type EmailMessage = { to: string; subject: string; text: string; html: string };
type EmailProvider = { send(message: EmailMessage & { from: string }, idempotencyKey: string): Promise<SendResult> };

const UNKNOWN: SendResult = { status: "pending", error: "접수 여부가 불분명합니다. Resend 발송 내역을 확인하세요." };

// https://resend.com/docs/api-reference/emails/send-email
const resend = (apiKey: string): EmailProvider => ({
  async send(m, idempotencyKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "orderloop/1.0",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ from: m.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      });
      const json = await res.json().catch(() => null);
      // 서버 오류·시간 초과·같은 키의 처리 중(409)은 접수됐을 수도 있다.
      if (res.status >= 500 || res.status === 408 || res.status === 409) return UNKNOWN;
      if (!res.ok) return { status: "failed", error: `이메일 발송 거절 (${res.status}${json?.name ? ` ${json.name}` : ""})` };
      return typeof json?.id === "string" && json.id ? { status: "sent", ref: json.id } : UNKNOWN;
    } catch {
      return UNKNOWN;
    }
  },
});

function config() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  return key && from && isEmail(from) ? { key, from: `${BRAND.name} <${from}>` } : null;
}

export function isEmailConfigured() {
  return Boolean(mockMode("email") || config());
}

/** attemptId 는 발송 기록의 id. 같은 시도가 두 번 전달돼도 Resend 가 한 번만 보낸다. */
export async function sendEmail(message: EmailMessage, attemptId: string): Promise<SendResult> {
  if (!isEmail(message.to)) return { status: "failed", error: "거래처 이메일 주소 형식이 올바르지 않습니다." };
  const mock = mockMode("email");
  if (mock) return mockSend(mock, attemptId);
  const c = config();
  if (!c) return { status: "skipped", error: "이메일 설정 전 (미발송)" };
  return resend(c.key).send({ ...message, from: c.from }, `order-request/${attemptId}`);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** 제목은 한 줄이어야 한다. 줄바꿈과 제어 문자를 없애 헤더 삽입을 막는다. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();

export function orderRequestEmail(v: { clinicName: string; clinicPhone: string; itemsText: string; link: string; text: string }) {
  const phone = formatPhone(v.clinicPhone) || "-";
  const html = `<!doctype html>
<html lang="ko"><body style="margin:0;padding:24px;font-family:sans-serif;color:#17303f">
<h1 style="font-size:20px">${escapeHtml(v.clinicName)} 발주 요청</h1>
<p>아래 품목의 발주를 요청했습니다.</p>
<p style="white-space:pre-wrap;background:#eef2f4;padding:16px;border-radius:8px">${escapeHtml(v.itemsText).replace(/\n/g, "<br>")}</p>
<p>병원 연락처: ${escapeHtml(phone)}</p>
<p><a href="${escapeHtml(v.link)}">발주서 열고 주문 확인하기</a></p>
<p style="font-size:12px;color:#5b6b76">링크를 연 뒤 ‘주문 확인했습니다’를 눌러야 병원에 확인이 전달됩니다. 링크는 승인 후 7일 동안 열 수 있습니다.<br>${escapeHtml(v.link)}</p>
</body></html>`;
  return { subject: oneLine(`[${BRAND.name}] ${v.clinicName} 발주 요청`).slice(0, 150), text: v.text, html };
}
