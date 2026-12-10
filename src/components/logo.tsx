import { BRAND } from "@/lib/brand";

/**
 * 로고 마크: 눈금통(바이알) 하나. 뚜껑 막대 + 통 + 파란 수위.
 * 대시보드의 재고 수위 눈금통과 같은 모양이다.
 */
export function LogoMark({
  size = 30,
  className,
  onDark = false,
}: {
  size?: number;
  className?: string;
  /** 어두운 배경 위에 놓일 때: 선을 흰색으로 */
  onDark?: boolean;
}) {
  const ink = onDark ? "#ffffff" : "#17303f";
  return (
    <svg
      width={(size * 26) / 30}
      height={size}
      viewBox="0 0 26 30"
      className={className}
      role="img"
      aria-label={`${BRAND.name} 로고`}
    >
      <rect x="1" y="0" width="24" height="4" rx="2" fill={ink} />
      <path d="M4 4h18v20a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="none" stroke={ink} strokeWidth="2" />
      <path d="M6 16h14v8a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" fill={onDark ? "#a9c3ee" : "#2b67c9"} />
    </svg>
  );
}

/** 마크 + 서비스명. tone="light"는 어두운 배경용(흰 글씨). */
export function Logo({
  size = 30,
  tone = "dark",
  className = "",
}: {
  size?: number;
  tone?: "dark" | "light";
  className?: string;
}) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-2.5 ${className}`}>
      <LogoMark size={size} onDark={tone === "light"} />
      <span
        className={`font-bold whitespace-nowrap ${tone === "light" ? "text-white" : "text-brand-900"}`}
        style={{ fontSize: size * 0.64 }}
      >
        {BRAND.name}
      </span>
    </span>
  );
}
