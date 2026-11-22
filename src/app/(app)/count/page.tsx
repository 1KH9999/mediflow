import { getContext } from "@/lib/context";
import { todayKST } from "@/lib/format";
import { CountForm, type CountItem } from "./count-form";

export default async function CountPage() {
  const { supabase, clinic } = await getContext();
  const { data } = await supabase
    .from("items")
    .select("id, name, spec, unit, safety_stock, stock_lots(id, expiry_date, lot_no, quantity)")
    .eq("clinic_id", clinic.id)
    .eq("active", true)
    .order("name");

  const items: CountItem[] = (data ?? []).map((i) => ({
    ...i,
    lots: [...(i.stock_lots ?? [])].sort((a, b) => (a.expiry_date ?? "9999").localeCompare(b.expiry_date ?? "9999")),
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">재고 실사</h1>
        <p className="text-sm text-zinc-500">
          실제 남은 수량을 유효기간별로 입력하세요. 다 쓴 로트는 0을 입력하면 정리됩니다. 저장하면 안전재고 미만 품목이 발주안으로 만들어집니다.
        </p>
      </div>
      <CountForm items={items} today={todayKST()} />
    </div>
  );
}
