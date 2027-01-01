import { getContext } from "@/lib/context";
import { todayKST } from "@/lib/format";
import { ItemForm, type Item } from "./item-form";
import { ItemList } from "./item-list";
import { ImportWizard } from "./import-wizard";

export default async function ItemsPage() {
  const { supabase, clinic } = await getContext();
  const [{ data: items, error: itemError }, { data: suppliers, error: supplierError }] = await Promise.all([
    supabase.from("item_stock").select("*").eq("clinic_id", clinic.id).order("name"),
    supabase
      .from("suppliers")
      .select("id, company, rep_name")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("company"),
  ]);

  if (itemError || supplierError) return <p role="alert" className="card">품목·거래처를 불러오지 못했습니다. 새로고침해 주세요.</p>;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">품목</h1>
        <p className="page-desc">병원에서 사용하는 의료기기와 안전재고·발주 기준을 관리합니다.</p>
      </div>
      <section className="card">
        <h2 className="card-title">엑셀로 재고 등록</h2>
        <ImportWizard today={todayKST()} />
      </section>
      <section className="card">
        <h2 className="card-title">품목 추가</h2>
        <ItemForm suppliers={suppliers ?? []} />
      </section>
      <section className="card">
        <ItemList items={(items ?? []) as Item[]} suppliers={suppliers ?? []} today={todayKST()} limit={todayKST(clinic.expiry_alert_days)} />
      </section>
    </div>
  );
}
