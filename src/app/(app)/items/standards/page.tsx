import Link from "next/link";
import { getContext } from "@/lib/context";
import { StandardsForm, type StandardItem } from "./standards-form";

export default async function StandardsPage() {
  const { supabase, clinic } = await getContext();
  const [{ data: items, error }, { data: suppliers, error: supplierError }] = await Promise.all([
    supabase
      .from("item_stock")
      .select("id, name, spec, unit, usable, safety_stock, reorder_qty, supplier_id")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("name"),
    supabase.from("suppliers").select("id, company").eq("clinic_id", clinic.id).eq("active", true).order("company"),
  ]);
  if (error || supplierError) return <p role="alert" className="card">품목을 불러오지 못했습니다. 새로고침해 주세요.</p>;

  const known = new Set((suppliers ?? []).map((s) => s.id));
  const missing = ((items ?? []) as StandardItem[])
    .map((i) => (i.supplier_id && known.has(i.supplier_id) ? i : { ...i, supplier_id: null }))
    .filter((i) => i.safety_stock === 0 || !i.supplier_id);
  return (
    <div className="space-y-6">
      <Link href="/items" className="text-sm text-brand-500 underline">← 품목</Link>
      <div>
        <h1 className="page-title">발주 기준 채우기</h1>
        <p className="page-desc">안전재고가 0이거나 거래처가 없는 품목은 부족해도 발주안이 자동으로 만들어지지 않습니다. 아는 것만 채우고 나머지는 비워 두세요.</p>
      </div>
      <StandardsForm items={missing} suppliers={suppliers ?? []} />
    </div>
  );
}
