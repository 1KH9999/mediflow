/** sent = 발송사 접수, pending = 접수 여부 불명, skipped = 설정이 없어 보내지 않음. 실제 도착은 어느 값으로도 알 수 없다. */
export type SendResult = { status: "sent" | "failed" | "skipped" | "pending"; error?: string; ref?: string };
