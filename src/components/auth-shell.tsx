import { ClipboardCheck, CalendarClock, MessageCircleMore } from "lucide-react";
import { Logo } from "@/components/logo";
import { BRAND } from "@/lib/brand";

const FEATURES = [
  { icon: ClipboardCheck, title: "유효기간별 재고 실사", desc: "휴대폰으로 남은 수량만 입력하면 끝" },
  { icon: MessageCircleMore, title: "부족하면 발주안 자동 생성", desc: "승인 한 번이면 영업사원에게 카톡으로" },
  { icon: CalendarClock, title: "유효기간 임박 알림", desc: "버려지는 필러·스킨부스터를 줄여요" },
];

/** 로그인·병원 등록 화면 공통 레이아웃: 왼쪽 브랜드 패널 + 오른쪽 폼 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-brand-900 px-12 py-12 text-white lg:flex lg:flex-col">
        {/* 배경 장식 */}
        <div className="pointer-events-none absolute -top-32 -right-24 h-96 w-96 rounded-full bg-brand-700/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-[28rem] w-[28rem] rounded-full bg-brand-600/25 blur-3xl" />

        <Logo tone="light" size={36} />
        <div className="relative mt-auto mb-auto max-w-md">
          <p className="mb-3 text-sm font-medium text-accent-300">{BRAND.tagline}</p>
          <h2 className="text-[34px] leading-tight font-bold tracking-tight">
            재고 확인부터 발주까지,
            <br />
            카톡 대신 클릭 한 번으로.
          </h2>
          <ul className="mt-10 space-y-5">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
                  <f.icon className="h-5 w-5 text-accent-300" />
                </span>
                <span>
                  <span className="block font-semibold">{f.title}</span>
                  <span className="block text-sm text-brand-200">{f.desc}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-300">© {new Date().getFullYear()} {BRAND.name}</p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo size={36} />
            <p className="mt-2 text-sm text-zinc-500">{BRAND.tagline}</p>
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
