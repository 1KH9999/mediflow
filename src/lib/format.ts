export const ORDER_STATUS: Record<string, { label: string; className: string }> = {
  draft: { label: "승인 대기", className: "badge bg-low-50 text-low-800" },
  sent: { label: "승인 완료", className: "badge bg-brand-100 text-brand-700" },
  confirmed: { label: "거래처 확인", className: "badge bg-measure-50 text-measure-700" },
  received: { label: "입고 완료", className: "badge bg-brand-50 text-brand-600" },
  cancelled: { label: "취소", className: "badge bg-brand-50 text-brand-500" },
};

/** 'YYYY-MM-DD' 또는 ISO 시각 → '12월 8일' (weekday: true면 '12월 8일 화요일') */
export function fmtMonthDay(d: string, weekday = false) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00+09:00`) : new Date(d);
  return date.toLocaleDateString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    ...(weekday ? { weekday: "long" } : {}),
  });
}

export function fmtDate(d: string | null | undefined) {
  if (!d) return "-";
  return new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });
}

export function fmtDateTime(d: string | null | undefined) {
  if (!d) return "-";
  return new Date(d).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 한국시간 기준 오늘(+offset일) 날짜 'YYYY-MM-DD' */
export function todayKST(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Seoul",
  });
}

/** 오늘(한국시간) 기준 남은 일수 */
export function daysUntil(date: string) {
  const today = new Date(todayKST());
  const target = new Date(date);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function normalizePhone(p: string) {
  return p.replace(/[^0-9]/g, "");
}

/** 숫자만 저장된 전화번호를 하이픈 형식으로 (02-555-0100, 010-1234-5678, 031-123-4567) */
export function formatPhone(p: string | null | undefined) {
  if (!p) return "";
  const d = normalizePhone(p);
  const m = d.startsWith("02")
    ? d.match(/^(02)(\d{3,4})(\d{4})$/)
    : d.match(/^(0\d{2})(\d{3,4})(\d{4})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : p;
}
