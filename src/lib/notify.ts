import crypto from "node:crypto";
import { formatPhone } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import { mockMode, mockSend } from "@/lib/delivery/mock";
import type { SendResult } from "@/lib/delivery/types";

/**
 * 카카오 알림톡 발송 (솔라피 API).
 * 환경변수가 없으면 실제 발송 없이 'skipped'로 기록만 한다 (개발/테스트용).
 *
 * 필요한 환경변수:
 *  SOLAPI_API_KEY, SOLAPI_API_SECRET  – 솔라피 콘솔에서 발급
 *  SOLAPI_SENDER                      – 등록된 발신번호 (알림톡 실패 시 문자 대체발송용)
 *  SOLAPI_PFID                        – 카카오 채널 발신프로필 ID
 *  SOLAPI_TEMPLATE_ORDER              – 승인된 '발주 요청' 템플릿 ID
 */

export type { SendResult };

export function isKakaoConfigured() {
  return Boolean(mockMode("alimtalk")) || hasSolapiConfig();
}

function hasSolapiConfig() {
  return Boolean(
    process.env.SOLAPI_API_KEY &&
      process.env.SOLAPI_API_SECRET &&
      process.env.SOLAPI_SENDER &&
      process.env.SOLAPI_PFID &&
      process.env.SOLAPI_TEMPLATE_ORDER,
  );
}

function authHeader() {
  const key = process.env.SOLAPI_API_KEY!;
  const secret = process.env.SOLAPI_API_SECRET!;
  const date = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString("hex");
  const signature = crypto.createHmac("sha256", secret).update(date + salt).digest("hex");
  return `HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${signature}`;
}

export async function sendAlimtalk(opts: {
  to: string;
  templateId: string;
  variables: Record<string, string>;
  attemptId: string;
}): Promise<SendResult> {
  const mock = mockMode("alimtalk");
  if (mock) return mockSend(mock, opts.attemptId);
  if (!hasSolapiConfig()) return { status: "skipped", error: "알림톡 설정 전 (미발송)" };
  const unknown: SendResult = { status: "pending", error: "접수 여부가 불분명합니다. 솔라피 발송 내역을 확인하세요." };
  try {
    const res = await fetch("https://api.solapi.com/messages/v4/send-many/detail", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Authorization: authHeader() },
      body: JSON.stringify({
        messages: [
          {
            to: opts.to,
            from: process.env.SOLAPI_SENDER,
            kakaoOptions: {
              pfId: process.env.SOLAPI_PFID,
              templateId: opts.templateId,
              variables: opts.variables,
            },
          },
        ],
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status >= 500 || res.status === 408) return unknown;
    if (!res.ok) return { status: "failed", error: json?.errorMessage ?? `HTTP ${res.status}` };
    const failed = json?.failedMessageList?.[0];
    if (failed) return { status: "failed", error: failed.statusMessage ?? "발송 실패" };
    if (!json?.groupInfo?.groupId) return unknown;
    return { status: "sent", ref: String(json.groupInfo.groupId) };
  } catch {
    return unknown;
  }
}

/** 발주 요청 메시지 (알림톡 템플릿과 문구를 맞춰야 함) */
export function orderRequestMessage(v: {
  clinicName: string;
  clinicPhone: string;
  itemsText: string;
  link: string;
}) {
  const phone = formatPhone(v.clinicPhone) || "-";
  const variables = {
    "#{병원명}": v.clinicName,
    "#{병원연락처}": phone,
    "#{품목목록}": v.itemsText,
    "#{확인링크}": v.link,
  };
  const body = [
    `[${BRAND.name}] 발주 요청`,
    ``,
    `${v.clinicName}에서 아래 품목의 발주를 요청했습니다.`,
    ``,
    v.itemsText,
    ``,
    `병원 연락처: ${phone}`,
    `발주 확인: ${v.link}`,
  ].join("\n");
  return { variables, body };
}
