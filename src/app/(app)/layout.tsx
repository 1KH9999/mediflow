import { getContext } from "@/lib/context";
import { NavLinks } from "@/components/nav-links";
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
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-bold">아이솔</span>
              <span className="text-sm text-zinc-500">{clinic.name}</span>
            </div>
            <form action={signOut} className="flex items-center gap-2 text-sm text-zinc-500">
              <span className="hidden sm:inline">{displayName || user.email}</span>
              <button className="underline">로그아웃</button>
            </form>
          </div>
          <NavLinks draftCount={count ?? 0} />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
