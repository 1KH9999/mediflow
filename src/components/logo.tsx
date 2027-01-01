import Image from "next/image";
import symbol from "./orderloop.png";
import { BRAND } from "@/lib/brand";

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
      <Image src={symbol} width={size} height={size} unoptimized alt="" className="shrink-0 rounded-[24%]" />
      <span
        className={`font-bold whitespace-nowrap ${tone === "light" ? "text-white" : "text-brand-900"}`}
        style={{ fontSize: size * 0.64 }}
      >
        {BRAND.name}
      </span>
    </span>
  );
}
