import Link from "next/link";
import { StockAdjust, type StockLot } from "./stock-adjust";

export type ShelfItem = {
  id: string;
  name: string;
  spec: string | null;
  unit: string;
  usable: number;
  expired: number;
  safety_stock: number;
};

/**
 * 재고 수위: 품목마다 눈금통 하나.
 * 통 가득 = 안전재고의 2배, 주황 점선 = 안전재고. 점선이 통마다 이어져 한 줄의 기준선이 된다.
 * 안전재고 대비 부족한 품목부터 왼쪽에 놓는다.
 */
export function StockShelf({ items, lots }: { items: ShelfItem[]; lots: StockLot[] | null }) {
  if (items.length === 0) {
    return (
      <section className="rounded-2xl bg-white px-6 py-12 text-center">
        <p className="text-[15px] text-brand-600">아직 등록된 품목이 없어요. 품목을 등록하면 여기에 재고 수위가 보입니다.</p>
        <Link href="/items" className="btn mt-4">
          품목 등록하기
        </Link>
      </section>
    );
  }

  const ratio = (i: ShelfItem) => (i.safety_stock > 0 ? i.usable / i.safety_stock : Number.POSITIVE_INFINITY);
  const sorted = [...items].sort((a, b) => ratio(a) - ratio(b));

  return (
    <section aria-labelledby="shelf-title" className="rounded-2xl bg-white px-2 pt-10 pb-6 sm:px-7">
      <h2 id="shelf-title" className="sr-only">
        품목별 재고 수위
      </h2>
      <div className="overflow-x-auto overflow-y-hidden pb-2">
        <ul className="flex w-max gap-14 px-[30px]">
          {sorted.map((i) => {
            const max = i.safety_stock > 0 ? i.safety_stock * 2 : Math.max(i.usable, 1);
            const fill = Math.min(i.usable / max, 1) * 100;
            const low = i.usable < i.safety_stock;
            return (
              <li key={i.id} className="flex w-[104px] flex-col items-center gap-3.5">
                <div
                  className="tube"
                  role="img"
                  aria-label={`${i.name} 사용 가능 ${i.usable}${i.unit}, 안전재고 ${i.safety_stock}${i.unit}`}
                >
                  <div
                    className={`absolute inset-x-0 bottom-0 rounded-b-xl ${low ? "bg-low-500" : "bg-measure-200"}`}
                    style={{ height: `${fill}%` }}
                  />
                  {i.safety_stock > 0 && <div className="tube-safety bottom-1/2" />}
                </div>
                <div className="text-center">
                  <div className="text-sm leading-snug font-semibold">{i.name}</div>
                  {i.spec && <div className="text-[13px] text-brand-500">{i.spec}</div>}
                  <div className={`mt-1.5 text-base font-bold ${low ? "text-low-700" : "text-brand-900"}`}>
                    {i.usable}
                    <span className="text-[13px] font-normal text-brand-500">
                      {" "}
                      / {i.safety_stock} {i.unit}
                    </span>
                  </div>
                  {i.expired > 0 && <div className="text-xs text-low-700">기한 지난 {i.expired} 제외</div>}
                </div>
                {lots && <StockAdjust item={i} lots={lots.filter((lot) => lot.item_id === i.id)} />}
              </li>
            );
          })}
        </ul>
      </div>
      {!lots && <p role="alert" className="px-4 text-sm text-low-700">재고 정보를 불러오지 못해 수량을 조절할 수 없습니다. 새로고침해 주세요.</p>}
      <p className="mt-5 flex items-center gap-2.5 px-4 text-[13px] text-brand-500 sm:px-0">
        <span aria-hidden="true" className="w-7 shrink-0 border-t-2 border-dashed border-low-700" />
        안전재고. 통이 가득 차면 안전재고의 두 배 이상입니다.
      </p>
    </section>
  );
}
