import type { Channel } from "./channels";
import type { SendResult } from "./types";

export type MockMode = "success" | "failure" | "timeout";

/**
 * 개발·테스트용 모의 발송. 운영(NODE_ENV=production)에서는 값이 있어도 무시한다.
 *  DELIVERY_MOCK_ALIMTALK, DELIVERY_MOCK_EMAIL = success | failure | timeout
 */
export function mockMode(channel: Channel): MockMode | null {
  if (process.env.NODE_ENV === "production") return null;
  const v = channel === "email" ? process.env.DELIVERY_MOCK_EMAIL : process.env.DELIVERY_MOCK_ALIMTALK;
  return v === "success" || v === "failure" || v === "timeout" ? v : null;
}

export function mockSend(mode: MockMode, attemptId: string): SendResult {
  const ref = `mock:${attemptId}`;
  if (mode === "success") return { status: "sent", ref };
  if (mode === "failure") return { status: "failed", error: "모의 발송 실패", ref };
  return { status: "pending", error: "모의 발송 응답 없음. 접수 여부를 알 수 없습니다.", ref };
}
