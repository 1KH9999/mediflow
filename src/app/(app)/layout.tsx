import Link from "next/link";
import { LogOut } from "lucide-react";
import { getContext } from "@/lib/context";
import { NavLinks } from "@/components/nav-links";
import { Logo } from "@/components/logo";
import { signOut } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, clinic, displayName, user } = await getContext();
  const { count } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("clinic_id", clinic.id)
    .eq("status", "draft");

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 bg-brand-900 text-white shadow-[0_1px_0_rgba(0,0,0,0.08)]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex items-center justify-between gap-3 pt-3 pb-1">
            <div className="flex min-w-0 items-center gap-3">
              <Link href="/" aria-label="대시보드로" className="shrink-0">
                <Logo tone="light" size={30} />
              </Link>
              <span className="min-w-0 truncate rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-brand-100 ring-1 ring-white/10">
                {clinic.name}
              </span>
            </div>
            <form action={signOut} className="flex shrink-0 items-center gap-3 text-sm">
              <span className="hidden text-brand-200 sm:inline">{displayName || user.email}</span>
              <button
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-brand-200 transition hover:bg-white/10 hover:text-white"
                title="로그아웃"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">로그아웃</span>
              </button>
            </form>
          </div>
          <NavLinks draftCount={count ?? 0} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
