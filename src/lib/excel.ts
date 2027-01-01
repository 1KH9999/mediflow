import ExcelJS from "exceljs";

export const ITEM_COLUMNS = [
  { key: "name", header: "품목명*", width: 24, example: "리쥬란 힐러" },
  { key: "manufacturer", header: "제조사", width: 14, example: "파마리서치" },
  { key: "spec", header: "규격", width: 10, example: "2cc" },
  { key: "unit", header: "단위", width: 8, example: "시린지" },
  { key: "safety_stock", header: "안전재고", width: 10, example: 10 },
  { key: "reorder_qty", header: "발주수량", width: 10, example: 20 },
  { key: "supplier_company", header: "거래처명", width: 16, example: "OO메디칼" },
  { key: "supplier_rep", header: "영업사원", width: 12, example: "홍길동 과장" },
  { key: "supplier_phone", header: "거래처 휴대폰", width: 16, example: "010-1234-5678" },
  { key: "quantity", header: "현재수량", width: 10, example: 15 },
  { key: "expiry_date", header: "유효기간(YYYY-MM-DD)", width: 20, example: "2027-06-30" },
  { key: "memo", header: "메모", width: 20, example: "" },
] as const;

export type ItemRow = {
  row: number;
  name: string;
  manufacturer: string;
  spec: string;
  unit: string;
  safety_stock: number;
  reorder_qty: number;
  supplier_company: string;
  supplier_rep: string;
  supplier_phone: string;
  quantity: number | null;
  expiry_date: string | null;
  memo: string;
};

export async function buildItemTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("품목");
  ws.columns = ITEM_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.getColumn("supplier_phone").numFmt = "@";
  ws.getColumn("expiry_date").numFmt = "@";
  ws.addRow(Object.fromEntries(ITEM_COLUMNS.map((c) => [c.key, c.example])));

  const guide = wb.addWorksheet("작성방법");
  [
    "1. '품목' 시트의 예시 행(2행)을 지우고 품목을 한 줄에 하나씩 입력하세요.",
    "2. 품목명은 필수입니다. 같은 품목명+규격이 이미 있으면 정보가 갱신됩니다.",
    "3. 안전재고: 재고가 이 수량 미만이 되면 발주안이 만들어집니다.",
    "4. 발주수량: 발주안에 기본으로 들어갈 수량입니다.",
    "5. 거래처는 휴대폰 번호로 구분합니다. 없는 번호면 새 거래처로 등록됩니다.",
    "6. 현재수량/유효기간은 새로 등록되는 품목에만 초기 재고로 반영됩니다.",
    "   유효기간이 여러 개면 행을 복사하고 현재수량·유효기간만 바꾸세요.",
    "7. 기존 품목은 빈 칸도 기본값으로 갱신되므로 정보를 모두 입력하세요.",
  ].forEach((t) => guide.addRow([t]));
  guide.getColumn(1).width = 90;

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("text" in v && typeof v.text === "string") return v.text;
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
  }
  return String(v).trim();
}

function toInt(s: string, fallback: number | null) {
  if (!s) return fallback;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ""));
  return n <= 2147483647 ? n : NaN;
}

function toDate(s: string): string | null | "invalid" {
  if (!s) return null;
  const m = s.match(/^([1-9]\d{3})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (!m) return "invalid";
  const d = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  const date = new Date(d);
  return Number.isNaN(date.getTime()) || !date.toISOString().startsWith(d) ? "invalid" : d;
}

export async function parseItemSheet(buf: ArrayBuffer): Promise<{ rows: ItemRow[]; errors: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet("품목") ?? wb.worksheets[0];
  if (!ws) return { rows: [], errors: ["시트를 찾을 수 없습니다."] };

  // 헤더 위치로 열 매핑 (열 순서가 바뀌어도 동작)
  const headerIdx: Record<string, number> = {};
  const errors: string[] = [];
  ws.getRow(1).eachCell((cell, col) => {
    const h = cellText(cell.value).replace(/\s/g, "");
    const c = ITEM_COLUMNS.find((c) => c.header.replace(/\s/g, "") === h);
    if (c && headerIdx[c.key]) errors.push(`중복된 열: ${c.header}`);
    if (c) headerIdx[c.key] = col;
  });
  const missing = ITEM_COLUMNS.filter(c => !headerIdx[c.key]);
  if (missing.length) errors.push(`빠진 열: ${missing.map(c => c.header).join(", ")}. 양식을 다시 확인해 주세요.`);
  if (errors.length) return { rows: [], errors };

  const rows: ItemRow[] = [];
  const firstRows = new Map<string, number>();
  const lotRows = new Map<string, number>();
  ws.eachRow((row, r) => {
    if (r === 1) return;
    const get = (k: string) => cellText(row.getCell(headerIdx[k]).value).trim();
    if (ITEM_COLUMNS.some(c => {
      const value = row.getCell(headerIdx[c.key]).value;
      return value && typeof value === "object" && ("formula" in value || "sharedFormula" in value || "error" in value);
    })) {
      errors.push(`${r}행: 수식·오류 셀을 확인하고 값으로 붙여넣어 주세요.`);
      return;
    }
    const name = get("name");
    if (!name) {
      if (ITEM_COLUMNS.some(c => get(c.key))) errors.push(`${r}행: 품목명이 필요합니다.`);
      return;
    }
    const safety = toInt(get("safety_stock"), 0);
    const reorder = toInt(get("reorder_qty"), 1);
    const qty = toInt(get("quantity"), null);
    const exp = toDate(get("expiry_date"));
    if (Number.isNaN(safety) || Number.isNaN(reorder) || !reorder || Number.isNaN(qty)) {
      errors.push(`${r}행: 안전재고·현재수량은 0 이상, 발주수량은 1 이상의 정수로 입력하세요.`);
      return;
    }
    if (exp === "invalid") {
      errors.push(`${r}행: 유효기간 형식(YYYY-MM-DD)을 확인해 주세요.`);
      return;
    }
    if (exp && qty === null) {
      errors.push(`${r}행: 유효기간에 해당하는 현재수량이 필요합니다.`);
      return;
    }
    const phone = get("supplier_phone").replace(/[\s()-]/g, "");
    if ((phone || get("supplier_company") || get("supplier_rep")) && !/^0\d{8,10}$/.test(phone)) {
      errors.push(`${r}행: 거래처 휴대폰을 앞자리 0부터 입력하세요.`);
      return;
    }
    const key = JSON.stringify([name, get("spec")]);
    const first = firstRows.get(key);
    if (first && ITEM_COLUMNS.some(c => c.key !== "quantity" && c.key !== "expiry_date" &&
        get(c.key) !== cellText(ws.getRow(first).getCell(headerIdx[c.key]).value).trim())) {
      errors.push(`${r}행: ${first}행과 같은 품목입니다. 현재수량·유효기간 외의 정보는 같아야 합니다.`);
      return;
    }
    firstRows.set(key, first ?? r);
    const lotKey = JSON.stringify([key, exp]);
    if (lotRows.has(lotKey)) {
      errors.push(`${r}행: ${lotRows.get(lotKey)}행과 품목·규격·유효기간이 같습니다. 수량을 합쳐 주세요.`);
      return;
    }
    lotRows.set(lotKey, r);
    rows.push({
      row: r,
      name,
      manufacturer: get("manufacturer"),
      spec: get("spec"),
      unit: get("unit") || "개",
      safety_stock: safety as number,
      reorder_qty: reorder,
      supplier_company: get("supplier_company"),
      supplier_rep: get("supplier_rep"),
      supplier_phone: phone,
      quantity: qty,
      expiry_date: exp,
      memo: get("memo"),
    });
  });
  return { rows, errors };
}
