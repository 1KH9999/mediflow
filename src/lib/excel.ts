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
  ws.addRow(Object.fromEntries(ITEM_COLUMNS.map((c) => [c.key, c.example])));

  const guide = wb.addWorksheet("작성방법");
  [
    "1. '품목' 시트의 예시 행(2행)을 지우고 품목을 한 줄에 하나씩 입력하세요.",
    "2. 품목명은 필수입니다. 같은 품목명+규격이 이미 있으면 정보가 갱신됩니다.",
    "3. 안전재고: 재고가 이 수량 미만이 되면 발주안이 만들어집니다.",
    "4. 발주수량: 발주안에 기본으로 들어갈 수량입니다.",
    "5. 거래처는 휴대폰 번호로 구분합니다. 없는 번호면 새 거래처로 등록됩니다.",
    "6. 현재수량/유효기간은 새로 등록되는 품목에만 초기 재고로 반영됩니다.",
    "   (같은 품목의 유효기간이 여러 개면 품목명을 반복해서 여러 줄로 적으세요.)",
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
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : NaN;
}

function toDate(s: string): string | null | "invalid" {
  if (!s) return null;
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return "invalid";
  const d = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return Number.isNaN(new Date(d).getTime()) ? "invalid" : d;
}

export async function parseItemSheet(buf: ArrayBuffer): Promise<{ rows: ItemRow[]; errors: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: ["시트를 찾을 수 없습니다."] };

  // 헤더 위치로 열 매핑 (열 순서가 바뀌어도 동작)
  const headerIdx: Record<string, number> = {};
  ws.getRow(1).eachCell((cell, col) => {
    const h = cellText(cell.value).replace(/\s/g, "");
    const c = ITEM_COLUMNS.find((c) => c.header.replace(/\s/g, "") === h);
    if (c) headerIdx[c.key] = col;
  });
  if (!headerIdx.name) return { rows: [], errors: ["'품목명*' 열을 찾을 수 없습니다. 양식을 다시 내려받아 주세요."] };

  const rows: ItemRow[] = [];
  const errors: string[] = [];
  ws.eachRow((row, r) => {
    if (r === 1) return;
    const get = (k: string) => (headerIdx[k] ? cellText(row.getCell(headerIdx[k]).value) : "");
    const name = get("name");
    if (!name) return;
    const safety = toInt(get("safety_stock"), 0);
    const reorder = toInt(get("reorder_qty"), 1);
    const qty = toInt(get("quantity"), null);
    const exp = toDate(get("expiry_date"));
    if (Number.isNaN(safety) || Number.isNaN(reorder) || Number.isNaN(qty as number)) {
      errors.push(`${r}행: 숫자 칸을 확인해 주세요.`);
      return;
    }
    if (exp === "invalid") {
      errors.push(`${r}행: 유효기간 형식(YYYY-MM-DD)을 확인해 주세요.`);
      return;
    }
    rows.push({
      row: r,
      name,
      manufacturer: get("manufacturer"),
      spec: get("spec"),
      unit: get("unit") || "개",
      safety_stock: safety as number,
      reorder_qty: Math.max(1, reorder as number),
      supplier_company: get("supplier_company"),
      supplier_rep: get("supplier_rep"),
      supplier_phone: get("supplier_phone").replace(/[^0-9]/g, ""),
      quantity: qty,
      expiry_date: exp,
      memo: get("memo"),
    });
  });
  return { rows, errors };
}
