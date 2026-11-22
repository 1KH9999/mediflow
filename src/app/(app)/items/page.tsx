import { getContext } from "@/lib/context";
import { ItemForm, type Item } from "./item-form";
import { ItemList } from "./item-list";
import { ImportForm } from "./import-form";

export default async function ItemsPage() {
  const { supabase, clinic } = await getContext();
  const [{ data: items }, { data: suppliers }] = await Promise.all([
    supabase.from("item_stock").select("*").eq("clinic_id", clinic.id).order("name"),
    supabase
      .from("suppliers")
      .select("id, company, rep_name")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("company"),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">품목</h1>
        <p className="text-sm text-zinc-500">병원에서 사용하는 의료기기와 안전재고·발주 기준을 관리합니다.</p>
      </div>
      <section className="card">
        <h2 className="mb-3 font-semibold">엑셀로 한 번에 등록</h2>
        <ImportForm />
      </section>
      <section className="card">
        <h2 className="mb-3 font-semibold">품목 추가</h2>
        <ItemForm suppliers={suppliers ?? []} />
      </section>
      <section className="card">
        <ItemList items={(items ?? []) as Item[]} suppliers={suppliers ?? []} />
      </section>
    </div>
  );
}
