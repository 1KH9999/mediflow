import { getContext } from "@/lib/context";
import { SupplierForm } from "./supplier-form";
import { SupplierList } from "./supplier-list";

export default async function SuppliersPage() {
  const { supabase, clinic } = await getContext();
  const [{ data: suppliers }, { data: items }] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, company, rep_name, phone, memo, active")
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
        <h1 className="text-xl font-bold">거래처</h1>
        <p className="text-sm text-zinc-500">발주 승인 시 이 번호로 카카오 알림톡이 발송됩니다.</p>
      </div>
      <section className="card">
        <h2 className="mb-3 font-semibold">거래처 추가</h2>
        <SupplierForm />
      </section>
      <section className="card">
        <SupplierList suppliers={suppliers ?? []} itemCounts={itemCounts} />
      </section>
    </div>
  );
}
