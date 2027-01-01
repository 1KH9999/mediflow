"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import type { ReceiptSource } from "@/lib/receipt-types";

export type ReceiptInput = {
  requestId: string;
  source: ReceiptSource;
  orderId: string | null;
  supplierId: string | null;
  documentNo: string | null;
  documentDate: string | null;
  note: string | null;
  lines: { item_id: string; quantity: number; expiry_date: string | null; lot_no: string | null; unit_price: number | null }[];
  closeRemainder: boolean;
  /** 초과 입고·중복 문서를 담당자가 확인했는지 */
  confirmed: boolean;
  barcodes: { code: string; item_id: string; relink: boolean }[];
};

export type OverReceipt = { item_id: string; name: string; spec: string | null; unit: string; ordered: number; received: number; incoming: number };
export type DuplicateDocument = { receipt_id: string; order_id: string | null; document_no: string; document_date: string | null; created_at: string };

export type SaveReceiptResult =
  | { status: "saved"; orderStatus: string | null; replayed: boolean; barcodeErrors: string[] }
  | { status: "confirm"; over: OverReceipt[]; duplicates: DuplicateDocument[] }
  | { status: "error"; error: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function message(error: { code?: string; message: string }) {
  if (error.code === "P0001" || error.code === "42501") return error.message;
  if (error.code === "40P01" || error.code === "40001") return "다른 재고 작업과 겹쳤습니다. 저장되지 않았으니 다시 눌러 주세요.";
  if (error.code === "22008" || error.code === "22007") return "날짜를 다시 확인해 주세요.";
  return "저장하지 못했습니다. 입력값을 확인하고 다시 시도해 주세요.";
}

export async function saveReceipt(input: ReceiptInput): Promise<SaveReceiptResult> {
  const { supabase, clinic } = await getContext();
  for (const l of input.lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 1) return { status: "error", error: "입고 수량은 1 이상의 정수여야 합니다." };
    if (l.expiry_date && !DATE.test(l.expiry_date)) return { status: "error", error: "유효기간 형식이 올바르지 않습니다." };
  }
  if (input.documentDate && !DATE.test(input.documentDate)) return { status: "error", error: "문서 날짜 형식이 올바르지 않습니다." };

  const { data, error } = await supabase.rpc("save_receipt", {
    p_clinic: clinic.id,
    p_request: input.requestId,
    p_source: input.source,
    p_order: input.orderId,
    p_supplier: input.supplierId,
    p_document_no: input.documentNo,
    p_document_date: input.documentDate,
    p_note: input.note,
    p_lines: input.lines,
    p_close_remainder: input.closeRemainder,
    p_allow_over: input.confirmed,
    p_allow_duplicate: input.confirmed,
  });
  if (error) {
    if (error.hint === "needs_confirmation") {
      const detail = JSON.parse(error.details) as { over: OverReceipt[]; duplicates: DuplicateDocument[] };
      return { status: "confirm", ...detail };
    }
    return { status: "error", error: message(error) };
  }

  // 바코드 연결은 재고와 별개다. 실패해도 입고는 유지하고 따로 알린다.
  const barcodeErrors: string[] = [];
  for (const b of input.barcodes) {
    const { error: linkError } = await supabase.rpc("link_barcode", {
      p_clinic: clinic.id, p_code: b.code, p_item: b.item_id, p_relink: b.relink,
    });
    if (linkError) barcodeErrors.push(`${b.code}: ${message(linkError)}`);
  }

  revalidatePath("/", "layout");
  const saved = data as { order_status: string | null; replayed: boolean };
  return { status: "saved", orderStatus: saved.order_status, replayed: saved.replayed, barcodeErrors };
}

/** 바코드에 연결된 품목. 처음 보는 코드면 item이 null이다. */
export async function lookupBarcode(code: string): Promise<{ item: { id: string; name: string } | null } | { error: string }> {
  const { supabase, clinic } = await getContext();
  const { data, error } = await supabase
    .from("item_barcodes")
    .select("items(id, name)")
    .eq("clinic_id", clinic.id)
    .eq("code", code)
    .maybeSingle();
  if (error) return { error: "바코드를 조회하지 못했습니다. 다시 스캔해 주세요." };
  return { item: (data?.items as unknown as { id: string; name: string } | undefined) ?? null };
}

export async function closeRemainder(orderId: string): Promise<{ error?: string }> {
  const { supabase } = await getContext();
  const { error } = await supabase.rpc("close_order_remainder", { p_order: orderId });
  if (error) return { error: message(error) };
  revalidatePath("/", "layout");
  return {};
}
