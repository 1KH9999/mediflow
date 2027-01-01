"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "대시보드" },
  { href: "/count", label: "재고 실사" },
  { href: "/orders", label: "발주" },
  { href: "/receive", label: "입고" },
  { href: "/items", label: "품목" },
  { href: "/suppliers", label: "거래처" },
  { href: "/settings", label: "설정" },
];

export function NavLinks({ draftCount }: { draftCount: number }) {
  const path = usePathname();
  return (
    <nav
      aria-label="주 메뉴"
      className="-mx-1 flex w-full gap-0.5 overflow-x-auto [scrollbar-width:none] lg:mx-0 lg:ml-auto lg:w-auto"
    >
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-10 items-center rounded-lg px-3 text-[15px] whitespace-nowrap transition ${
              active ? "bg-brand-100 font-semibold text-brand-900" : "text-brand-600 hover:bg-brand-50 hover:text-brand-900"
            }`}
          >
            {l.label}
            {l.href === "/orders" && draftCount > 0 && (
              <span
                className="ml-1.5 min-w-5 rounded-full bg-low-700 px-1.5 text-center text-xs leading-5 font-semibold text-white"
                aria-label={`승인 대기 ${draftCount}건`}
              >
                {draftCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
