import Link from "next/link";
import { getContext } from "@/lib/context";
import { NewOrderForm, type OrderItem } from "./new-order-form";

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ item?: string | string[] }> }) {
  const { item } = await searchParams;
  const { supabase, clinic } = await getContext();
  const [{ data: items, error }, { data: suppliers, error: supplierError }, { data: drafts, error: draftError }] = await Promise.all([
    supabase
      .from("item_stock")
      .select("id, name, spec, manufacturer, unit, usable, on_order, safety_stock, reorder_qty, supplier_id")
      .eq("clinic_id", clinic.id)
      .eq("active", true)
      .order("name"),
    supabase.from("suppliers").select("id, company").eq("clinic_id", clinic.id).eq("active", true).order("company"),
    supabase.from("orders").select("order_lines(item_id, quantity)").eq("clinic_id", clinic.id).eq("status", "draft"),
  ]);
  if (error || supplierError || draftError) return <p role="alert" className="card">품목을 불러오지 못했습니다. 새로고침해 주세요.</p>;

  const drafted = Object.fromEntries(
    (drafts ?? []).flatMap((o) => (o.order_lines as { item_id: string; quantity: number }[]).map((l) => [l.item_id, l.quantity])),
  );
  return (
    <div className="space-y-6">
      <Link href="/orders" className="text-sm text-brand-500 underline">← 발주 목록</Link>
      <div>
        <h1 className="page-title">품목 골라 발주하기</h1>
        <p className="page-desc">재고가 충분해도 필요한 품목을 골라 담을 수 있습니다. 승인하기 전에는 거래처에 보내지 않습니다.</p>
      </div>
      <NewOrderForm
        items={(items ?? []) as OrderItem[]}
        suppliers={suppliers ?? []}
        drafted={drafted}
        initial={typeof item === "string" ? item : undefined}
      />
    </div>
  );
}
