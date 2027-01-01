// 엑셀 행 → 등록용 행 변환 (서버 전용). 칸 단위 검사만 하고,
// 품목 간 중복·기존 데이터와의 비교는 DB 함수 preview_stock_import 가 맡는다.
import {
  FIELD_LABEL, HEAD_ROWS, IMPORT_FIELDS, IMPORT_MAX_ROWS, normalizeHeader, suggestHeaderRow,
  type ImportField, type ImportIssue, type ImportMapping, type SheetHead,
} from "./import-mapping";
import { ImportFileError, readWorkbook, verticalMerges, type Cell } from "./import-xlsx";

export type ImportRow = {
  row: number;
  name: string | null;
  spec: string | null;
  unit: string | null;
  quantity: number | null;
  expiry_date: string | null;
  lot_no: string | null;
  manufacturer: string | null;
  safety_stock: number | null;
  reorder_qty: number | null;
  supplier_company: string | null;
  supplier_rep: string | null;
  supplier_phone: string | null;
  supplier_email: string | null;
  memo: string | null;
  issues: Omit<ImportIssue, "row">[];
};

const MAX_QTY = 1_000_000;
const MAX_LEN: Partial<Record<ImportField, number>> = {
  name: 200, spec: 100, unit: 20, lot_no: 100, manufacturer: 100, supplier_company: 100, supplier_rep: 100, supplier_email: 200, memo: 1000,
};

const clean = (s: string) => s.normalize("NFC").replace(/[\s\u200b\ufeff]+/g, " ").trim();
/** 값이 없다는 뜻으로 흔히 적는 표기 */
const isNone = (s: string) => /^(?:[-–—]+|없음|해당\s?없음|n\/?a)$/i.test(s);

export function inspectWorkbook(data: ArrayBuffer | Uint8Array): SheetHead[] {
  return readWorkbook(data).map((s) => {
    const head = [...s.rows.keys()].filter((r) => r <= HEAD_ROWS).sort((a, b) => a - b).map((row) => ({
      row,
      cells: Array.from({ length: s.columnCount }, (_, i) => clean(s.rows.get(row)!.get(i + 1)?.text ?? "").slice(0, 60)),
    }));
    return {
      name: s.name, hidden: s.hidden, error: s.error, rowCount: s.rows.size, columnCount: s.columnCount,
      suggestedHeader: suggestHeaderRow(head), head,
    };
  });
}

export type DateResult = { date: string | null; warn?: string; error?: string };

const validDate = (y: number, m: number, d: number) => {
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : null;
};

const MONTH_HINT = "유효기간에 일자가 없습니다. '연·월만 있으면 말일로 읽기'를 선택하거나 날짜까지 적어 주세요";

/** 글자로 적힌 날짜. 순서가 불분명하면 추측하지 않는다. */
export function parseDateText(input: string, monthEnd = false): DateResult {
  const s = clean(input.normalize("NFKC")).replace(/\s*\([월화수목금토일](?:요일)?\)\s*$/, "");
  if (!s || isNone(s)) return { date: null };
  const wrong = { date: null, error: `유효기간 '${s.slice(0, 30)}'을(를) 날짜로 읽을 수 없습니다. 2027-06-30처럼 적어 주세요` };
  const done = (y: number, m: number, d: number, warn = false): DateResult => {
    const date = validDate(y, m, d);
    if (!date) return wrong;
    return warn ? { date, warn: `유효기간 '${s}'을(를) ${date}로 읽었습니다` } : { date };
  };
  const month = (y: number, m: number): DateResult => {
    if (!validDate(y, m, 1)) return wrong;
    if (!monthEnd) return { date: null, error: MONTH_HINT };
    return done(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate(), true);
  };
  let m = /^(\d{4})\s?[-./]\s?(\d{1,2})\s?[-./]\s?(\d{1,2})\s?\.?(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/.exec(s)
    ?? /^(\d{4})\s?년\s?(\d{1,2})\s?월\s?(\d{1,2})\s?일$/.exec(s)
    ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return done(+m[1], +m[2], +m[3]);
  m = /^(\d{4})\s?[-./]\s?(\d{1,2})\s?\.?$/.exec(s) ?? /^(\d{4})\s?년\s?(\d{1,2})\s?월$/.exec(s);
  if (m) return month(+m[1], +m[2]);
  // 두 자리 연도는 국내 표기(연-월-일)로 읽되 반드시 확인하도록 알린다.
  m = /^'?(\d{2})\s?[-./]\s?(\d{1,2})\s?[-./]\s?(\d{1,2})\s?\.?$/.exec(s)
    ?? /^'?(\d{2})\s?년\s?(\d{1,2})\s?월\s?(\d{1,2})\s?일$/.exec(s)
    ?? /^(\d{2})(\d{2})(\d{2})$/.exec(s);
  if (m) return done(2000 + +m[1], +m[2], +m[3], true);
  // 6/30/2027, 30/6/2027 처럼 한쪽이 12를 넘을 때만 확정할 수 있다.
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(s);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    if (b > 12 || a === b) return done(y, a, b, true);
    if (a > 12) return done(y, b, a, true);
    return { date: null, error: `유효기간 '${s}'은(는) 월·일 순서가 불분명합니다. 2027-06-30처럼 적어 주세요` };
  }
  return wrong;
}

function parseDateCell(c: Cell, monthEnd: boolean): DateResult {
  if (c.kind === "date") {
    const [y, m, d] = (c.date ?? "").split("-").map(Number);
    const date = validDate(y, m, d);
    if (!date) return { date: null, error: `유효기간 '${c.text}'이(가) 올바르지 않습니다 (2000~2099년)` };
    if (c.partial === "month") return parseDateText(date.slice(0, 7), monthEnd);
    return c.partial === "noyear" ? { date, warn: `연도가 표시되지 않는 유효기간을 ${date}로 읽었습니다` } : { date };
  }
  if (c.kind === "number" && !/^20\d{6}$/.test(c.text))
    return { date: null, error: `유효기간 칸에 숫자(${c.text})가 있습니다. 셀 서식을 날짜로 바꾸거나 2027-06-30처럼 적어 주세요` };
  return parseDateText(c.text, monthEnd);
}

/** null 은 빈 칸. 0과 구분된다. */
function parseQuantity(c: Cell, label: string, min: number): { value: number | null; error?: string } {
  const s = clean(c.text.normalize("NFKC"));
  let n = NaN;
  if (c.kind === "number") n = Math.abs(c.num! - Math.round(c.num!)) < 1e-9 ? Math.round(c.num!) : c.num!;
  else if (c.kind === "text" && /^[-−]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(s)) n = Number(s.replace(/,/g, "").replace("−", "-"));
  const bad = (why: string) => ({ value: null, error: `${label} '${s.slice(0, 30)}': ${why}` });
  if (Number.isNaN(n)) return bad("숫자만 입력해 주세요");
  if (n < 0) return bad("음수는 입력할 수 없습니다");
  if (!Number.isInteger(n)) return bad("소수는 입력할 수 없습니다");
  if (n < min) return bad(`${min} 이상이어야 합니다`);
  if (n > MAX_QTY) return bad(`최대 ${MAX_QTY.toLocaleString("ko-KR")}까지 입력할 수 있습니다`);
  return { value: n === 0 ? 0 : n };
}

export function parsePhone(input: string): { phone: string | null; restored?: boolean } {
  let d = input.normalize("NFKC").replace(/[\s().\-–]/g, "").replace(/^(?:\+|00)82/, "0").replace(/^00/, "0");
  let restored = false;
  // 숫자로 저장되면서 앞자리 0이 사라진 번호
  if (/^(?:1[016789]\d{7,8}|2\d{8}|[3-6]\d{8,9}|70\d{8})$/.test(d)) { d = `0${d}`; restored = true; }
  return /^0\d{8,10}$/.test(d) ? { phone: d, restored } : { phone: null };
}

export function parseRows(
  data: ArrayBuffer | Uint8Array,
  sheetName: string,
  headerRow: number,
  mapping: ImportMapping,
  monthEnd = false,
): { rows: ImportRow[]; notes: string[] } {
  const sheet = readWorkbook(data, sheetName)[0];
  if (!sheet) throw new ImportFileError("선택한 시트를 찾을 수 없습니다. 파일을 다시 선택해 주세요.");
  if (sheet.error) throw new ImportFileError(sheet.error);
  const fields = IMPORT_FIELDS.map((f) => f.key).filter((k) => mapping[k]);
  if (!mapping.name) throw new ImportFileError("품목명 열을 선택해 주세요.");
  const cols = new Set(fields.map((k) => mapping[k]!));
  if (cols.size !== fields.length) throw new ImportFileError("한 열을 두 항목에 연결할 수 없습니다.");

  const rowNos = [...sheet.rows.keys()].filter((r) => r > headerRow).sort((a, b) => a - b);
  const merged = verticalMerges(sheet, cols, rowNos.at(-1) ?? 0);
  const header = normalizeHeader(sheet.rows.get(headerRow)?.get(mapping.name)?.text ?? "");

  const rows: ImportRow[] = [];
  let formulas = 0;
  let hidden = 0;
  for (const r of rowNos) {
    const cells = sheet.rows.get(r)!;
    if (!fields.some((k) => cells.has(mapping[k]!))) continue; // 연결한 열이 모두 빈 행
    if (rows.length >= IMPORT_MAX_ROWS) throw new ImportFileError(`한 번에 ${IMPORT_MAX_ROWS.toLocaleString("ko-KR")}행까지 등록할 수 있습니다. 파일을 나누어 주세요.`);
    const out: ImportRow = {
      row: r, name: null, spec: null, unit: null, quantity: null, expiry_date: null, lot_no: null, manufacturer: null,
      safety_stock: null, reorder_qty: null, supplier_company: null, supplier_rep: null, supplier_phone: null, supplier_email: null,
      memo: null, issues: [],
    };
    rows.push(out);
    if (sheet.hiddenRows.has(r)) hidden++;
    const error = (message: string) => out.issues.push({ level: "error", message });
    const warn = (message: string) => out.issues.push({ level: "warn", message });
    let nameFailed = false;

    for (const k of fields) {
      const col = mapping[k]!;
      const label = FIELD_LABEL[k];
      const fail = (message: string) => { error(message); if (k === "name") nameFailed = true; };
      let cell = cells.get(col);
      const top = merged.get(`${r},${col}`);
      if (top !== undefined) {
        cell = top > headerRow ? sheet.rows.get(top)?.get(col) : undefined;
        if (cell && (k === "quantity" || k === "expiry_date" || k === "lot_no")) {
          fail(`${label} 칸이 ${top}행과 병합되어 있습니다. 병합을 풀고 행마다 적어 주세요`);
          continue;
        }
      }
      if (!cell) continue;
      if (cell.unsafe) { fail(`${label}: ${cell.unsafe}. 값으로 붙여넣어 주세요`); continue; }
      if (cell.kind === "error") { fail(`${label}: 오류 값(${cell.text})이 있습니다`); continue; }
      if (cell.formula) formulas++;

      if (k === "quantity" || k === "safety_stock" || k === "reorder_qty") {
        const q = parseQuantity(cell, label, k === "reorder_qty" ? 1 : 0);
        if (q.error) error(q.error);
        out[k] = q.value;
        continue;
      }
      if (k === "expiry_date") {
        const d = parseDateCell(cell, monthEnd);
        if (d.error) error(d.error);
        if (d.warn) warn(d.warn);
        out.expiry_date = d.date;
        continue;
      }
      if (cell.kind === "date") { fail(`${label} 칸이 날짜(${cell.text})로 바뀌어 있습니다. 텍스트 서식으로 다시 적어 주세요`); continue; }
      if (cell.kind === "number" && Math.abs(cell.num!) >= 1e15) { fail(`${label}: 긴 숫자의 끝자리가 손실되었습니다. 텍스트 서식으로 다시 적어 주세요`); continue; }
      const s = clean(cell.text);
      if (!s || (k !== "name" && k !== "spec" && isNone(s))) continue;
      if (k === "supplier_phone") {
        const p = parsePhone(s);
        if (!p.phone) error(`거래처 연락처 '${s.slice(0, 30)}'을(를) 확인해 주세요. 번호 하나만 지역번호부터 적어 주세요`);
        else if (p.restored) warn(`거래처 연락처 앞에 0을 붙여 ${p.phone}로 읽었습니다`);
        out.supplier_phone = p.phone;
        continue;
      }
      const max = MAX_LEN[k]!;
      if (s.length > max) { fail(`${label}이(가) 너무 깁니다 (최대 ${max}자)`); continue; }
      if (k === "supplier_email") {
        const e = s.toLowerCase();
        if (/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e)) out.supplier_email = e;
        else error(`거래처 이메일 '${s.slice(0, 40)}'을(를) 확인해 주세요`);
        continue;
      }
      out[k] = s;
    }

    if (out.name && (/^(?:총\s?합계|합\s?계|총\s?계|소\s?계)$/.test(out.name) || (header && normalizeHeader(out.name) === header))) {
      out.issues = [{ level: "skip", message: `'${out.name}' 행은 품목이 아니어서 제외합니다` }];
      out.name = null;
    } else {
      if (!out.name && !nameFailed) error("품목명이 비어 있습니다");
      if (out.supplier_company === "OO메디칼" && out.supplier_phone === "01012345678") error("양식의 예시 행입니다. 지우고 다시 선택해 주세요");
    }
  }
  const notes: string[] = [];
  if (formulas) notes.push(`수식 칸 ${formulas}개는 파일에 저장된 계산값을 사용했습니다.`);
  if (hidden) notes.push(`엑셀에서 숨겨진 행 ${hidden}개도 포함했습니다.`);
  return { rows, notes };
}
