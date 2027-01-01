import Link from "next/link";
import { ArrowRight, ClipboardList, PackageCheck, Send } from "lucide-react";
import { BRAND } from "@/lib/brand";

export const metadata = {
  title: "서비스 소개",
  description: "병원에서 의료기기와 소모품의 재고를 확인하고 거래처별 발주부터 입고까지 관리하는 서비스입니다.",
};

const steps = [
  { icon: ClipboardList, title: "재고 실사", text: "유효기간과 로트별로 남은 수량을 입력하면 안전재고보다 부족한 품목이 거래처별 발주안에 모입니다." },
  { icon: Send, title: "발주 검토와 전달", text: "담당자가 수량과 수신처를 확인해 승인합니다. 거래처는 전달받은 링크에서 로그인 없이 주문을 확인할 수 있습니다." },
  { icon: PackageCheck, title: "입고 처리", text: "배송된 수량과 유효기간을 기록하면 재고에 반영됩니다. 대시보드에서 다음 실사에 필요한 정보도 확인하세요." },
];

export default function AboutPage() {
  return (
    <>
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-20 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="text-sm font-semibold text-measure-700">{BRAND.tagline}</p>
          <h1 className="mt-4 text-3xl leading-tight font-bold tracking-tight sm:text-5xl">
            남은 수량을 입력하면<br />거래처별 발주안이 준비됩니다
          </h1>
          <p className="mt-5 max-w-md leading-7 text-brand-700">
            {BRAND.name}는 병원 담당자가 재고를 확인하고 거래처에 주문을 전달한 뒤 입고까지 관리하는 서비스입니다.
          </p>
          <Link href="/guide" className="btn mt-7">
            직원용 시작 가이드 <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
        <figure className="rounded-3xl bg-surface p-5 sm:p-8">
          <figcaption className="mb-4 flex items-center justify-between gap-3 font-semibold">
            멸균 거즈 <span className="text-xs text-brand-600">재고 예시 · 단위 팩</span>
          </figcaption>
          <div className="rounded-2xl bg-white p-5">
            <div className="flex justify-between text-sm">
              <strong className="text-low-700">남은 수량 4</strong>
              <span>안전재고 10</span>
            </div>
            <div aria-hidden="true" className="my-4 h-3 rounded-full bg-brand-100">
              <div className="h-full w-2/5 rounded-full bg-low-500" />
            </div>
            <p className="text-sm leading-6 text-brand-700">안전재고보다 6팩 부족해 미리 정한 기본 발주수량이 발주안에 들어갑니다.</p>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-brand-900 p-5 text-white">
            <span>승인 대기</span><strong className="text-xl">발주안 12팩</strong>
          </div>
        </figure>
      </section>
      <section aria-label="이용 흐름" className="bg-surface">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-3 md:py-14">
          {steps.map(({ icon: Icon, title, text }) => (
            <div key={title}>
              <Icon aria-hidden="true" className="mb-3 text-measure-700" />
              <h2 className="text-lg font-bold">{title}</h2>
              <p className="mt-2 leading-7 text-brand-700">{text}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
