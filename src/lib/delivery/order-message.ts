import { orderRequestMessage } from "@/lib/notify";

/** 거래처 확인 링크의 도메인. 운영에서 설정이 없으면 null. */
export function siteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  return process.env.NODE_ENV === "development" ? "http://localhost:3000" : null;
}

export type MessageLine = { quantity: number; items: { name: string; spec: string | null; unit: string } };

/** 알림톡·이메일·복사용 메시지가 모두 같은 내용을 쓰도록 한곳에서 만든다. */
export function buildOrderMessage(v: {
  site: string;
  token: string;
  clinic: { name: string; phone: string | null };
  note: string | null;
  lines: MessageLine[];
}) {
  const itemsText =
    v.lines.map((l) => `- ${l.items.name}${l.items.spec ? ` ${l.items.spec}` : ""} ${l.quantity}${l.items.unit}`).join("\n") +
    (v.note ? `\n요청사항: ${v.note}` : "");
  const content = { clinicName: v.clinic.name, clinicPhone: v.clinic.phone ?? "", itemsText, link: `${v.site}/o/${v.token}` };
  return { ...content, ...orderRequestMessage(content) };
}
