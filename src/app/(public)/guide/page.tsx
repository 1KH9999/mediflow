import Link from "next/link";

export const metadata = {
  title: "직원용 시작 가이드",
  description: "병원 담당자가 거래처와 품목을 등록하고 첫 실사부터 발주와 입고까지 진행하는 순서입니다.",
};

const steps = [
  {
    title: "병원 확인",
    text: "로그인 후 화면 상단의 병원명을 확인하세요. 처음 이용한다면 병원 관리자에게 기존 등록 여부를 먼저 확인하세요. 다른 병원이 보이면 입력을 멈추고 로그아웃하세요.",
  },
  {
    title: "거래처와 품목 등록",
    text: "‘거래처’에서 담당자 연락처를 확인하고 ‘품목’에서 연결할 거래처와 규격, 단위를 지정하세요. 안전재고는 발주를 검토할 기준이고, 기본 발주수량은 발주안에 넣을 수량입니다.",
  },
  {
    title: "재고 실사",
    text: "품목의 단위를 확인하고 유효기간과 로트별로 남은 수량을 입력하세요. ‘실사 저장’을 누른 뒤 ‘발주’에서 승인 대기 목록을 확인하세요. 유효기간이 지난 수량은 사용 가능 재고에서 빠집니다.",
  },
  {
    title: "발주 검토와 승인",
    text: "진행 중인 주문과 중복되지 않는지 확인하세요. 거래처, 수신 번호, 품목, 규격과 수량을 대조한 뒤 실제 주문할 때만 승인하세요. 연습은 승인 전에 멈추세요.",
  },
  {
    title: "전달 여부 확인",
    text: "발송 기록을 확인하세요. 알림톡 설정 전이라 미발송으로 표시되면 ‘메시지 복사’를 눌러 해당 거래처 담당자에게만 직접 보내세요. 발송 결과가 불분명하면 재발송 전에 거래처에 수신 여부를 확인하세요.",
  },
  {
    title: "입고 처리",
    text: "‘발주’에서 해당 주문을 열고 실제 받은 수량과 유효기간, 로트를 대조하세요. 누락이나 오배송이 있으면 완료 전에 거래처와 확인하세요. ‘입고 완료’ 후 대시보드에서 반영된 재고를 확인하세요.",
  },
];

export default function GuidePage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 print:py-4">
      <p className="text-sm font-semibold text-measure-700">직원용 시작 가이드</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight print:text-xl">첫 재고 실사부터 입고까지</h1>
      <aside className="my-7 rounded-2xl bg-measure-50 p-5 leading-relaxed print:my-3 print:border print:p-2 print:text-sm">
        <strong>환자 이름이나 진료 정보는 입력하지 마세요.</strong> 주문 링크를 가진 사람은 로그인 없이 주문을 볼 수 있습니다. 링크를 단체 대화방이나 공개 게시판에 올리지 마세요.
      </aside>
      <ol className="divide-y divide-rule">
        {steps.map(({ title, text }, i) => (
          <li key={title} className="flex break-inside-avoid gap-4 py-5 print:py-2">
            <span className="font-bold tabular-nums text-measure-700">{String(i + 1).padStart(2, "0")}</span>
            <div>
              <h2 className="font-bold">{title}</h2>
              <p className="mt-1 leading-7 text-brand-700 print:text-sm">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 flex flex-wrap gap-3 print:hidden">
        <Link className="btn" href="/">앱 열기</Link>
        <Link className="btn-outline" href="/about">서비스 소개</Link>
      </div>
    </article>
  );
}
