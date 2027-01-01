import type { RecognizedDocument, RecognizedLine } from "@/lib/receipt-types";

const MAX_LINES = 200;
const MAX_TEXT = 200;
const FIELDS = ["name", "spec", "quantity", "unit", "unit_price", "lot_no", "expiry_date"] as const;
type Field = (typeof FIELDS)[number];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 실제로 있는 날짜인지까지 확인한다. */
function validDate(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2100) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** 값이 규칙에 맞지 않으면 null과 bad=true. 타입 자체가 다르면 예외로 전체를 거절한다. */
function text(v: unknown, max = MAX_TEXT): { value: string | null; bad: boolean } {
  if (v === null) return { value: null, bad: false };
  if (typeof v !== "string") throw new Error("type");
  const value = v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!value) return { value: null, bad: false };
  return value.length > max ? { value: null, bad: true } : { value, bad: false };
}

function date(v: unknown): { value: string | null; bad: boolean } {
  const t = text(v);
  return t.value !== null && !validDate(t.value) ? { value: null, bad: true } : t;
}

function number(v: unknown, min: number, max: number): { value: number | null; bad: boolean } {
  if (v === null) return { value: null, bad: false };
  if (typeof v !== "number") throw new Error("type");
  return Number.isFinite(v) && v >= min && v <= max ? { value: v, bad: false } : { value: null, bad: true };
}

/** 재고 수량은 1 이상의 정수만 받는다. 소수·음수(반품)는 담당자가 확인한다. */
function wholeNumber(v: unknown, max: number) {
  const n = number(v, 1, max);
  return n.value !== null && !Number.isInteger(n.value) ? { value: null, bad: true } : n;
}

function line(v: unknown): RecognizedLine | null {
  if (!isObject(v) || !Array.isArray(v.uncertain)) throw new Error("type");
  const parsed = {
    name: text(v.name),
    spec: text(v.spec),
    quantity: wholeNumber(v.quantity, 1_000_000),
    unit: text(v.unit, 30),
    unit_price: number(v.unit_price, 0, 10_000_000_000),
    lot_no: text(v.lot_no, 100),
    expiry_date: date(v.expiry_date),
  };
  if (FIELDS.every((f) => parsed[f].value === null && !parsed[f].bad)) return null;

  const uncertain = new Set<Field>(FIELDS.filter((f) => (v.uncertain as unknown[]).includes(f) || parsed[f].bad));
  if (parsed.name.value === null) uncertain.add("name");
  if (parsed.quantity.value === null) uncertain.add("quantity");
  return {
    name: parsed.name.value ?? "",
    spec: parsed.spec.value,
    quantity: parsed.quantity.value,
    unit: parsed.unit.value,
    unit_price: parsed.unit_price.value,
    lot_no: parsed.lot_no.value,
    expiry_date: parsed.expiry_date.value,
    uncertain: [...uncertain],
  };
}

/** 제공자 응답을 검증한다. 구조가 다르면 null, 값만 잘못되면 그 칸을 비우고 확인 대상으로 표시한다. */
export function parseDocument(v: unknown): RecognizedDocument | null {
  try {
    if (!isObject(v) || !Array.isArray(v.lines) || v.lines.length > MAX_LINES) return null;
    return {
      supplier_name: text(v.supplier_name).value,
      document_no: text(v.document_no, 100).value,
      document_date: date(v.document_date).value,
      lines: v.lines.map(line).filter((l) => l !== null),
    };
  } catch {
    return null;
  }
}
