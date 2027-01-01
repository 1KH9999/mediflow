import { getContext } from "@/lib/context";
import { SupplierForm } from "./supplier-form";
import { SupplierList } from "./supplier-list";

export default async function SuppliersPage() {
  const { supabase, clinic } = await getContext();
  const [{ data: suppliers }, { data: items }] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, company, rep_name, phone, email, preferred_channel, memo, active")
      .eq("clinic_id", clinic.id)
      .order("active", { ascending: false })
      .order("company"),
    supabase.from("items").select("supplier_id").eq("clinic_id", clinic.id).eq("active", true),
  ]);

  const itemCounts: Record<string, number> = {};
  for (const i of items ?? []) if (i.supplier_id) itemCounts[i.supplier_id] = (itemCounts[i.supplier_id] ?? 0) + 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">거래처</h1>
        <p className="page-desc">발주를 승인할 때 선호 발송 방식이 기본으로 선택됩니다.</p>
      </div>
      <section className="card">
        <h2 className="card-title">거래처 추가</h2>
        <SupplierForm />
      </section>
      <section className="card">
        <SupplierList suppliers={suppliers ?? []} itemCounts={itemCounts} />
      </section>
    </div>
  );
}
