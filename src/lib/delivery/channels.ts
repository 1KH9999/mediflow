// 발송 채널 규칙. 서버와 화면이 함께 쓰므로 비밀값이나 환경변수를 다루지 않는다.
export type Channel = "alimtalk" | "email";
export type PreferredChannel = Channel | "both" | "manual";

export const CHANNELS: Channel[] = ["alimtalk", "email"];
export const CHANNEL_LABEL: Record<Channel, string> = { alimtalk: "카카오 알림톡", email: "이메일" };
export const PREFERRED_LABEL: Record<PreferredChannel, string> = {
  alimtalk: "카카오 알림톡",
  email: "이메일",
  both: "알림톡 + 이메일",
  manual: "직접 전달 (메시지 복사)",
};

export type Contacts = { phone: string | null; email: string | null };

export function isPreferredChannel(v: string): v is PreferredChannel {
  return Object.hasOwn(PREFERRED_LABEL, v);
}

/** 연락처가 등록되어 있어 쓸 수 있는 채널 */
export function availableChannels(c: Contacts): Channel[] {
  return CHANNELS.filter((ch) => (ch === "email" ? c.email : c.phone));
}

/** 거래처의 선호 방식 중 연락처가 실제로 있는 채널 */
export function defaultChannels(preferred: string, c: Contacts): Channel[] {
  return availableChannels(c).filter((ch) => preferred === "both" || preferred === ch);
}

/** 선호 방식에 필요한 연락처가 빠졌으면 안내 문구 */
export function contactError(preferred: PreferredChannel, c: Contacts): string | null {
  if (!c.phone && !c.email) return "휴대폰 번호와 이메일 중 하나는 입력해 주세요.";
  if ((preferred === "alimtalk" || preferred === "both") && !c.phone) return "알림톡으로 보내려면 휴대폰 번호가 필요합니다.";
  if ((preferred === "email" || preferred === "both") && !c.email) return "이메일로 보내려면 이메일 주소가 필요합니다.";
  return null;
}

/** 발송에 쓸 수 있는 단일 이메일 주소인지. 줄바꿈·쉼표·꺾쇠 등은 받지 않는다. */
export function isEmail(v: string) {
  return v.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(v);
}

export type Attempt = {
  id: string;
  channel: Channel | null; // 채널 구분이 없던 기록은 알림톡이다
  status: string;
  error: string | null;
  provider_ref: string | null;
  created_at: string;
};

export function latestAttempt<T extends Attempt>(attempts: T[], channel: Channel): T | undefined {
  return attempts
    .filter((a) => (a.channel ?? "alimtalk") === channel)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

export type DeliveryState = "none" | "requested" | "accepted" | "unknown" | "failed" | "skipped";

/** 발송 기록 → 화면 상태. 확인되지 않은 결과는 절대 성공으로 보지 않는다. */
export function deliveryState(a: Attempt | undefined, now: number): DeliveryState {
  if (!a) return "none";
  if (a.status === "sent") return "accepted";
  if (a.status === "failed") return "failed";
  if (a.status === "skipped") return "skipped";
  // 결과가 아직 저장되지 않은 30초 이내의 시도만 '요청 중'이다.
  if (!a.error && now - new Date(a.created_at).getTime() < 30_000) return "requested";
  return "unknown";
}

export const DELIVERY_TEXT: Record<DeliveryState, { label: string; hint: string; className: string }> = {
  none: { label: "발송 요청 없음", hint: "승인만 되었고 이 방식으로는 보내지 않았습니다.", className: "badge bg-brand-50 text-brand-600" },
  requested: { label: "발송 요청 중", hint: "결과를 기다리고 있습니다. 잠시 후 새로고침하세요.", className: "badge bg-brand-100 text-brand-700" },
  accepted: { label: "발송사 접수", hint: "발송사가 요청을 접수했습니다. 실제 도착 여부는 확인되지 않습니다.", className: "badge bg-measure-50 text-measure-700" },
  unknown: { label: "결과 확인 필요", hint: "접수 여부를 알 수 없습니다. 발송사 내역이나 거래처에 확인한 뒤, 요청 5분 후부터 다시 보낼 수 있습니다.", className: "badge bg-low-50 text-low-800" },
  failed: { label: "발송 실패", hint: "이 방식만 다시 보내거나 메시지를 복사해 직접 보내세요.", className: "badge bg-low-100 text-low-700" },
  skipped: { label: "미발송 (설정 전)", hint: "발송 설정이 없어 보내지 않았습니다. 메시지를 복사해 직접 보내세요.", className: "badge bg-low-50 text-low-800" },
};

export const isMockRef = (ref: string | null | undefined) => Boolean(ref?.startsWith("mock:"));
