"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, ClipboardList, ShoppingCart, Package, Building2, Settings } from "lucide-react";

const LINKS = [
  { href: "/", label: "대시보드", icon: LayoutDashboard },
  { href: "/count", label: "재고 실사", icon: ClipboardList },
  { href: "/orders", label: "발주", icon: ShoppingCart },
  { href: "/items", label: "품목", icon: Package },
  { href: "/suppliers", label: "거래처", icon: Building2 },
  { href: "/settings", label: "설정", icon: Settings },
];

export function NavLinks({ draftCount }: { draftCount: number }) {
  const path = usePathname();
  return (
    <nav className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1.5 border-b-2 px-3 pt-2 pb-2.5 text-sm whitespace-nowrap transition ${
              active
                ? "border-accent-400 font-semibold text-white"
                : "border-transparent text-brand-200 hover:text-white"
            }`}
          >
            <l.icon className="h-4 w-4" />
            {l.label}
            {l.href === "/orders" && draftCount > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-400 px-1.5 text-[11px] leading-[18px] font-bold text-amber-950">
                {draftCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
