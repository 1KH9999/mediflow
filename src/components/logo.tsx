import { BRAND } from "@/lib/brand";

/**
 * 로고 마크: 다크 그린 라운드 사각형 안에 바이알(약병).
 * 민트색 내용물 = 재고 수위, 병목에서 돋아난 잎 = 그린 브랜드.
 */
export function LogoMark({
  size = 32,
  className,
  onDark = false,
}: {
  size?: number;
  className?: string;
  /** 어두운(다크 그린) 배경 위에 놓일 때: 사각형을 한 톤 밝게 해서 구분되게 */
  onDark?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={className}
      role="img"
      aria-label={`${BRAND.name} 로고`}
    >
      <rect width="32" height="32" rx="8" fill={onDark ? "#216548" : "#113426"} />
      {/* 잎 */}
      <path d="M17.2 7.4c.4-2.6 2.6-4.2 5.4-4.1-.2 2.8-2.3 4.6-5.4 4.1z" fill="#5fd3a0" />
      {/* 병목 */}
      <rect x="12.5" y="7" width="7" height="3" rx="1.2" fill="#ffffff" />
      {/* 병 몸통 */}
      <rect x="9.75" y="10.75" width="12.5" height="16.5" rx="3.75" fill="none" stroke="#ffffff" strokeWidth="2" />
      {/* 내용물(재고 수위) */}
      <rect x="12" y="17" width="8" height="8" rx="2" fill="#5fd3a0" />
    </svg>
  );
}

/** 마크 + 서비스명. tone="light"는 어두운 배경용(흰 글씨). */
export function Logo({
  size = 32,
  tone = "dark",
  className = "",
}: {
  size?: number;
  tone?: "dark" | "light";
  className?: string;
}) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-2 ${className}`}>
      <LogoMark size={size} onDark={tone === "light"} />
      <span
        className={`font-bold tracking-tight whitespace-nowrap ${tone === "light" ? "text-white" : "text-brand-900"}`}
        style={{ fontSize: size * 0.62 }}
      >
        {BRAND.name}
      </span>
    </span>
  );
}
