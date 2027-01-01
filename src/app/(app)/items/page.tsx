import Link from "next/link";
import { getContext } from "@/lib/context";
import { todayKST } from "@/lib/format";
import { ItemForm, type Item } from "./item-form";
import { ItemList } from "./item-list";
import { ImportWizard } from "./import-wizard";

const FILTERS = ["low", "expiry", "ordered", "missing"];

export default async function ItemsPage({ searchParams }: { searchParams: Promise<{ filter?: string | string[] }> }) {
  const { filter } = await searchParams;
  const { supabase, clinic } = await getContext();
  const [{ data: items, error: itemError }, { data: suppliers, error: supplierError }, { data: lots }] = await Promise.all([
    supabase.from("item_stock").select("*").eq("clinic_id", clinic.id).order("name"),
    supabase
      .from("suppliers")
      .select("id, company, rep_name")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("company"),
    supabase
      .from("stock_lots")
      .select("id, item_id, quantity, expiry_date, lot_no")
      .eq("clinic_id", clinic.id)
      .gt("quantity", 0)
      .order("expiry_date"),
  ]);

  if (itemError || supplierError) return <p role="alert" className="card">품목·거래처를 불러오지 못했습니다. 새로고침해 주세요.</p>;
  const known = new Set((suppliers ?? []).map((s) => s.id));
  const missing = ((items ?? []) as Item[]).filter((i) => i.active && (i.safety_stock === 0 || !i.supplier_id || !known.has(i.supplier_id))).length;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">품목</h1>
        <p className="page-desc">병원에서 사용하는 의료기기와 안전재고·발주 기준을 관리합니다.</p>
      </div>
      {missing > 0 && (
        <p className="rounded-xl bg-low-50 px-5 py-3.5 text-sm leading-relaxed text-low-800">
          안전재고나 거래처가 비어 있는 품목 {missing}개는 부족해도 발주안이 자동으로 만들어지지 않습니다.{" "}
          <Link href="/items/standards" className="font-semibold underline underline-offset-2">발주 기준 채우기</Link>
        </p>
      )}
      <section className="card">
        <h2 className="card-title">엑셀로 재고 등록</h2>
        <ImportWizard today={todayKST()} missing={missing} />
      </section>
      <section className="card">
        <h2 className="card-title">품목 추가</h2>
        <ItemForm suppliers={suppliers ?? []} />
      </section>
      <section id="list" className="card scroll-mt-32">
        <ItemList lots={lots} initialFilter={FILTERS.find((f) => f === filter) ?? ""} items={(items ?? []) as Item[]} suppliers={suppliers ?? []} today={todayKST()} limit={todayKST(clinic.expiry_alert_days)} />
      </section>
    </div>
  );
}
