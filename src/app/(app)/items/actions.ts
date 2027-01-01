"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { parseItemSheet } from "@/lib/excel";

export type FormState = { error?: string; ok?: number; message?: string };

function intField(v: FormDataEntryValue | null, fallback: number) {
  const n = Number(String(v ?? "").trim() || fallback);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

export async function saveItem(_: FormState, formData: FormData): Promise<FormState> {
  const { supabase, clinic } = await getContext();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "품목명을 입력해 주세요." };
  const safety = intField(formData.get("safety_stock"), 0);
  const reorder = intField(formData.get("reorder_qty"), 1);
  if (Number.isNaN(safety) || Number.isNaN(reorder) || reorder < 1)
    return { error: "안전재고/발주수량은 0 이상의 정수여야 합니다 (발주수량은 1 이상)." };

  const row = {
    clinic_id: clinic.id,
    name,
    manufacturer: String(formData.get("manufacturer") ?? "").trim() || null,
    spec: String(formData.get("spec") ?? "").trim() || null,
    unit: String(formData.get("unit") ?? "").trim() || "개",
    safety_stock: safety,
    reorder_qty: reorder,
    supplier_id: String(formData.get("supplier_id") ?? "") || null,
    memo: String(formData.get("memo") ?? "").trim() || null,
  };
  const { error } = id
    ? await supabase.from("items").update(row).eq("id", id)
    : await supabase.from("items").insert(row);
  if (error) {
    if (error.code === "23505") return { error: "같은 이름과 규격의 품목이 이미 있습니다." };
    return { error: error.message };
  }
  revalidatePath("/items");
  return { ok: Date.now() };
}

export async function setItemActive(id: string, active: boolean) {
  const { supabase } = await getContext();
  await supabase.from("items").update({ active }).eq("id", id);
  revalidatePath("/items");
}

export async function importItems(_: FormState, formData: FormData): Promise<FormState> {
  const { supabase, clinic } = await getContext();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "엑셀 파일을 선택해 주세요." };
  if (file.size > 900 * 1024) return { error: "파일이 너무 큽니다 (최대 900KB)." };

  let parsed;
  try {
    parsed = await parseItemSheet(await file.arrayBuffer());
  } catch {
    return { error: "엑셀 파일을 읽을 수 없습니다. .xlsx 형식인지 확인해 주세요." };
  }
  if (parsed.errors.length) return { error: `오류 ${parsed.errors.length}건으로 등록하지 않았습니다.\n${parsed.errors.slice(0, 5).join("\n")}` };
  if (!parsed.rows.length) return { error: "등록할 품목이 없습니다." };

  // 거래처: 휴대폰 번호 기준으로 찾거나 생성
  const { data: suppliers, error: supplierError } = await supabase.from("suppliers").select("id, phone, active").eq("clinic_id", clinic.id);
  const { data: existing, error: itemError } = await supabase.from("items").select("id, name, spec").eq("clinic_id", clinic.id);
  if (supplierError || itemError) return { error: "거래처·품목 조회에 실패해 등록하지 않았습니다." };
  const supplierByPhone = new Map((suppliers ?? []).map((s) => [s.phone, s.id]));
  const disabled = new Set(suppliers.filter(s => !s.active).map(s => s.phone));
  const companies = new Map<string, string>();
  for (const r of parsed.rows) {
    if (!r.supplier_phone) continue;
    if (disabled.has(r.supplier_phone)) return { error: `${r.row}행: 사용 중지된 거래처입니다.` };
    if (supplierByPhone.has(r.supplier_phone)) continue;
    if (!r.supplier_company) return { error: `${r.row}행: 새 거래처는 거래처명이 필요합니다.` };
    const company = companies.get(r.supplier_phone);
    if (company && company !== r.supplier_company) return { error: `${r.row}행: 같은 번호로 서로 다른 거래처가 입력되었습니다.` };
    companies.set(r.supplier_phone, r.supplier_company);
  }
  for (const r of parsed.rows) {
    if (!r.supplier_phone || supplierByPhone.has(r.supplier_phone)) continue;
    const { data, error } = await supabase
      .from("suppliers")
      .insert({ clinic_id: clinic.id, company: r.supplier_company, rep_name: r.supplier_rep || null, phone: r.supplier_phone })
      .select("id")
      .single();
    if (error) return { error: error.message };
    supplierByPhone.set(r.supplier_phone, data.id);
  }

  // 품목: 이름+규격 기준으로 갱신 또는 생성
  const key = (name: string, spec: string | null) => `${name}\u0000${spec ?? ""}`;
  const itemByKey = new Map((existing ?? []).map((i) => [key(i.name, i.spec), i.id]));
  const newItemIds = new Set<string>();
  const updatedIds = new Set<string>();
  let created = 0;
  let updated = 0;
  const stockLines: { item_id: string; quantity: number; expiry_date: string | null }[] = [];

  for (const r of parsed.rows) {
    const k = key(r.name, r.spec || null);
    const row = {
      clinic_id: clinic.id,
      name: r.name,
      manufacturer: r.manufacturer || null,
      spec: r.spec || null,
      unit: r.unit,
      safety_stock: r.safety_stock,
      reorder_qty: r.reorder_qty,
      supplier_id: r.supplier_phone ? supplierByPhone.get(r.supplier_phone)! : null,
      memo: r.memo || null,
      active: true,
    };
    let id = itemByKey.get(k);
    if (id) {
      if (!newItemIds.has(id) && !updatedIds.has(id)) {
        const { error } = await supabase.from("items").update(row).eq("id", id);
        if (error) return { error: `${r.row}행: ${error.message}` };
        updated++;
        updatedIds.add(id);
      }
    } else {
      const { data, error } = await supabase.from("items").insert(row).select("id").single();
      if (error) return { error: `${r.row}행: ${error.message}` };
      id = data.id as string;
      itemByKey.set(k, id);
      newItemIds.add(id);
      created++;
    }
    if (newItemIds.has(id) && r.quantity) {
      stockLines.push({ item_id: id, quantity: r.quantity, expiry_date: r.expiry_date });
    }
  }

  if (stockLines.length) {
    const { error } = await supabase.rpc("save_stock_count", {
      p_clinic: clinic.id,
      p_lines: stockLines,
      p_note: "엑셀 초기 재고",
    });
    if (error) {
      revalidatePath("/", "layout");
      return { error: `품목 정보는 저장됐지만 초기 재고 반영에 실패했습니다. 재고 실사에서 수량을 입력하세요. ${error.message}` };
    }
  }

  revalidatePath("/", "layout");
  return {
    ok: Date.now(),
    message: `신규 ${created}개, 갱신 ${updated}개 품목을 반영했습니다.${stockLines.length ? ` (초기 재고 ${stockLines.length}건)` : ""}`,
  };
}
