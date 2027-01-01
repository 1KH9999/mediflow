"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import {
  DEFAULT_OPTIONS, HEAD_ROWS, IMPORT_FIELDS, IMPORT_MAX_BYTES,
  type ImportMapping, type ImportOptions, type ImportPlan, type ImportResult, type SheetHead,
} from "@/lib/import-mapping";
import { inspectWorkbook, parseRows } from "@/lib/import-parse";
import { ImportFileError } from "@/lib/import-xlsx";

export type FormState = { error?: string; ok?: number };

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

export type StandardLine = { item_id: string; safety_stock?: number; reorder_qty?: number; supplier_id?: string };

/** 안전재고·발주수량·거래처를 여러 품목에 한꺼번에 저장한다. 하나라도 잘못되면 전부 저장하지 않는다. */
export async function fillStandards(lines: StandardLine[]): Promise<{ error: string } | { count: number }> {
  const { supabase, clinic } = await getContext();
  const int = (n: number | undefined, min: number) => n === undefined || (Number.isInteger(n) && n >= min);
  if (!Array.isArray(lines) || !lines.every((l) => int(l.safety_stock, 0) && int(l.reorder_qty, 1)))
    return { error: "안전재고는 0 이상, 발주수량은 1 이상의 정수로 입력해 주세요." };
  const { data, error } = await supabase.rpc("fill_item_standards", { p_clinic: clinic.id, p_lines: lines });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { count: data as number };
}

// ───────── 엑셀 가져오기 ─────────
// 단계마다 원본 파일을 다시 받아 서버에서 읽는다. 화면이 계산한 행은 받지 않는다.

async function readFile(formData: FormData): Promise<{ data: ArrayBuffer; name: string }> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new ImportFileError("엑셀 파일을 선택해 주세요.");
  if (file.size > IMPORT_MAX_BYTES) throw new ImportFileError("파일이 너무 큽니다 (최대 900KB).");
  return { data: await file.arrayBuffer(), name: file.name };
}

function importError(e: unknown): string {
  if (e instanceof ImportFileError) return e.message;
  console.error("엑셀 가져오기 실패", e instanceof Error ? e.name : "unknown");
  return "엑셀 파일을 읽을 수 없습니다. 엑셀에서 .xlsx 형식으로 다시 저장해 주세요.";
}

/** 1단계: 시트와 앞부분 행만 돌려준다. */
export async function inspectImport(formData: FormData): Promise<{ error: string } | { sheets: SheetHead[] }> {
  await getContext();
  try {
    return { sheets: inspectWorkbook((await readFile(formData)).data) };
  } catch (e) {
    return { error: importError(e) };
  }
}

async function readRequest(formData: FormData) {
  const { data, name } = await readFile(formData);
  let raw: { sheet?: unknown; header?: unknown; mapping?: Record<string, unknown>; options?: Record<string, unknown> } | null;
  try {
    raw = JSON.parse(String(formData.get("request") ?? ""));
  } catch {
    raw = null;
  }
  const header = Number(raw?.header);
  if (!raw || typeof raw.sheet !== "string" || !Number.isInteger(header) || header < 1 || header > HEAD_ROWS)
    throw new ImportFileError("시트와 헤더 행을 다시 선택해 주세요.");
  const mapping: ImportMapping = {};
  for (const { key } of IMPORT_FIELDS) {
    const col = raw.mapping?.[key];
    if (Number.isInteger(col) && Number(col) >= 1) mapping[key] = Number(col);
  }
  const options = Object.fromEntries(
    Object.entries(DEFAULT_OPTIONS).map(([k, v]) => [k, typeof raw.options?.[k] === "boolean" ? raw.options[k] : v]),
  ) as ImportOptions;
  return { name, options, ...parseRows(data, raw.sheet, header, mapping, options.month_end) };
}

/** 2단계: 미리보기. 읽기 전용 DB 함수만 호출한다. */
export async function previewImport(formData: FormData): Promise<{ error: string } | { plan: ImportPlan; notes: string[] }> {
  const { supabase, clinic } = await getContext();
  try {
    const { rows, notes, options } = await readRequest(formData);
    if (!rows.length) return { error: "헤더 아래에 등록할 행이 없습니다. 시트와 헤더 행을 확인해 주세요." };
    const { data, error } = await supabase.rpc("preview_stock_import", { p_clinic: clinic.id, p_rows: rows, p_options: options });
    if (error) return { error: error.message };
    return { plan: data as ImportPlan, notes };
  } catch (e) {
    return { error: importError(e) };
  }
}

/** 3단계: 확정. 같은 요청 번호로 다시 보내도 한 번만 반영된다. */
export async function confirmImport(
  formData: FormData,
  requestId: string,
  expected: string,
  confirmOverwrite: boolean,
): Promise<{ error: string; stale?: boolean } | { result: ImportResult }> {
  const { supabase, clinic } = await getContext();
  let result: ImportResult;
  try {
    const { rows, options, name } = await readRequest(formData);
    const { data, error } = await supabase.rpc("confirm_stock_import", {
      p_clinic: clinic.id,
      p_request: requestId,
      p_rows: rows,
      p_options: options,
      p_expected: expected,
      p_confirm_overwrite: confirmOverwrite,
      p_file_name: name,
    });
    if (error) {
      if (error.code === "PT409") return { error: error.message, stale: true };
      // 동시에 저장된 다른 작업과 겹친 경우. 전체가 취소된 상태다.
      if (["23505", "40P01", "55P03", "57014"].includes(error.code))
        return { error: "다른 작업과 겹쳐 등록하지 못했습니다. 저장된 내용은 없습니다. 다시 미리보기 해 주세요.", stale: true };
      return { error: error.message };
    }
    result = data as ImportResult;
  } catch (e) {
    return { error: importError(e) };
  }
  revalidatePath("/", "layout");
  return { result };
}
