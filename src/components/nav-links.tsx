"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "대시보드" },
  { href: "/count", label: "재고 실사" },
  { href: "/orders", label: "발주" },
  { href: "/items", label: "품목" },
  { href: "/suppliers", label: "거래처" },
  { href: "/settings", label: "설정" },
];

export function NavLinks({ draftCount }: { draftCount: number }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${
              active ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"
            }`}
          >
            {l.label}
            {l.href === "/orders" && draftCount > 0 && (
              <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-xs text-white">{draftCount}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
