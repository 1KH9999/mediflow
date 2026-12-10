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
      <header className="sticky top-0 z-20 border-b border-rule bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 sm:px-6">
          <Link href="/" aria-label="대시보드로" className="shrink-0 py-1.5">
            <Logo size={28} />
          </Link>
          <span className="min-w-0 truncate text-sm text-brand-600">{clinic.name}</span>
          <form action={signOut} className="ml-auto flex shrink-0 items-center gap-2 text-sm lg:order-last lg:ml-0">
            <span className="hidden text-brand-500 sm:inline">{displayName || user.email}</span>
            <button
              className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-brand-600 transition hover:bg-brand-100 hover:text-brand-900"
              aria-label="로그아웃"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">로그아웃</span>
            </button>
          </form>
          <NavLinks draftCount={count ?? 0} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-6">{children}</main>
    </div>
  );
}
