import Link from "next/link";
import { Logo } from "@/components/logo";
import { BRAND } from "@/lib/brand";

// 로그인 화면에 보여 주는 예시 수위 (통 가득 = 안전재고의 2배)
const SAMPLE = [
  { name: "스킨부스터", fill: 20, low: true },
  { name: "필러", fill: 70, low: false },
  { name: "톡신", fill: 62, low: false },
];

const POINTS = [
  "휴대폰으로 유효기간별 남은 수량만 입력하면 실사가 끝납니다.",
  "안전재고 아래로 내려가면 발주안이 자동으로 만들어집니다.",
  "발주안을 검토하고 거래처에 주문 확인 링크를 전달할 수 있습니다.",
];

/** 로그인·병원 등록 화면 공통 레이아웃: 왼쪽 서비스 소개 + 오른쪽 폼 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="hidden flex-col bg-surface px-14 py-12 lg:flex">
        <Logo size={32} />
        <div className="my-auto max-w-md">
          <h2 className="text-[34px] leading-tight font-bold tracking-[-0.02em]">
            재고 확인부터 입고까지,
            <br />
            거래처별로 관리하세요.
          </h2>
          <div aria-hidden="true" className="mt-12 flex gap-14 px-[30px]">
            {SAMPLE.map((s) => (
              <div key={s.name} className="flex w-14 flex-col items-center gap-3">
                <div className="tube bg-white">
                  <div
                    className={`absolute inset-x-0 bottom-0 rounded-b-xl ${s.low ? "bg-low-500" : "bg-measure-200"}`}
                    style={{ height: `${s.fill}%` }}
                  />
                  <div className="tube-safety bottom-1/2 -left-[44px] -right-[44px]" />
                </div>
                <span className={`text-sm font-semibold whitespace-nowrap ${s.low ? "text-low-700" : ""}`}>{s.name}</span>
              </div>
            ))}
          </div>
          <ul className="mt-12 space-y-3 text-[15px] leading-relaxed text-brand-700">
            {POINTS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-brand-500">
          © {new Date().getFullYear()} {BRAND.name}
        </p>
      </section>

      <section className="flex items-center justify-center bg-white px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo size={32} />
            <p className="mt-2 text-sm text-brand-600">{BRAND.tagline}</p>
          </div>
          {children}
          <nav aria-label="이용 안내" className="mt-8 flex justify-center gap-6 border-t border-rule pt-4 text-sm text-brand-700">
            <Link className="py-2 hover:underline" href="/about">서비스 소개·문의</Link>
            <Link className="py-2 hover:underline" href="/guide">직원용 시작 가이드</Link>
          </nav>
        </div>
      </section>
    </main>
  );
}
