import Link from "next/link";
import { Logo } from "@/components/logo";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <header className="border-b border-rule">
        <nav aria-label="서비스 안내" className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3 text-sm font-semibold sm:gap-7 sm:px-6">
          <Link href="/about" className="mr-auto flex"><Logo size={26} /></Link>
          <Link href="/guide" className="py-2 hover:underline print:hidden">직원 가이드</Link>
          <Link href="/" className="btn print:hidden">앱 열기</Link>
        </nav>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-rule text-sm text-brand-700">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-7 sm:px-6 print:py-2">
          <p>오더루프 운영사 · 주식회사 바롬홀딩스</p>
          <a className="font-semibold underline underline-offset-4" href="tel:01050217987">고객센터 010-5021-7987</a>
        </div>
      </footer>
    </div>
  );
}
