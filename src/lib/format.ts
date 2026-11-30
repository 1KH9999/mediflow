export const ORDER_STATUS: Record<string, { label: string; className: string }> = {
  draft: { label: "승인 대기", className: "bg-amber-100 text-amber-800" },
  sent: { label: "발송됨", className: "bg-blue-100 text-blue-800" },
  confirmed: { label: "거래처 확인", className: "bg-indigo-100 text-indigo-800" },
  received: { label: "입고 완료", className: "bg-emerald-100 text-emerald-800" },
  cancelled: { label: "취소", className: "bg-gray-100 text-gray-600" },
};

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
