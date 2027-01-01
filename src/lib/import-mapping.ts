// 엑셀 가져오기: 열 자동 연결 규칙과 공용 타입 (화면과 서버가 함께 사용, 외부 의존성 없음)

export const IMPORT_MAX_BYTES = 900 * 1024;
export const IMPORT_MAX_ROWS = 2000;
/** 헤더 행을 고를 수 있는 범위 */
export const HEAD_ROWS = 30;

export const IMPORT_FIELDS = [
  { key: "name", label: "품목명" },
  { key: "spec", label: "규격" },
  { key: "unit", label: "단위" },
  { key: "quantity", label: "현재수량" },
  { key: "expiry_date", label: "유효기간" },
  { key: "lot_no", label: "LOT" },
  { key: "manufacturer", label: "제조사" },
  { key: "safety_stock", label: "안전재고" },
  { key: "reorder_qty", label: "발주수량" },
  { key: "supplier_company", label: "거래처명" },
  { key: "supplier_rep", label: "영업사원" },
  { key: "supplier_phone", label: "거래처 연락처" },
  { key: "supplier_email", label: "거래처 이메일" },
  { key: "memo", label: "메모" },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
/** 항목 → 열 번호(1부터) */
export type ImportMapping = Partial<Record<ImportField, number>>;

export const FIELD_LABEL = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.key, f.label])) as Record<ImportField, string>;

export type ImportOptions = {
  /** 기존 품목의 재고도 파일에 맞춤 (기본 꺼짐) */
  overwrite_stock: boolean;
  /** 오류가 있는 품목은 빼고 나머지만 등록 */
  exclude_errors: boolean;
  /** 이름만 있고 찾을 수 없는 거래처는 비워 두고 등록 */
  skip_unknown_supplier: boolean;
  /** 부족 품목 발주안(draft) 만들기. 발송은 하지 않음 */
  create_drafts: boolean;
  /** 연·월만 있는 유효기간을 그 달 말일로 읽음 */
  month_end: boolean;
};

export const DEFAULT_OPTIONS: ImportOptions = {
  overwrite_stock: false,
  exclude_errors: false,
  skip_unknown_supplier: false,
  create_drafts: true,
  month_end: false,
};

export type SheetHead = {
  name: string;
  hidden: boolean;
  error?: string;
  rowCount: number;
  columnCount: number;
  suggestedHeader: number;
  head: { row: number; cells: string[] }[];
};

const EXACT: Record<ImportField, string[]> = {
  name: ["품목명", "품목", "상품명", "상품", "제품명", "제품", "품명", "약품명", "재료명", "물품명", "자재명", "itemname", "productname", "product", "item"],
  spec: ["규격", "용량", "사이즈", "규격용량", "용량규격", "제품규격", "품목규격", "spec", "specification", "size"],
  unit: ["단위", "수량단위", "재고단위", "unit", "uom"],
  quantity: ["현재수량", "현재고", "현재재고", "현재고수량", "현재재고수량", "재고", "재고수량", "재고량", "보유수량", "보유량", "잔량", "잔여수량", "실사수량", "실재고", "stock", "onhand"],
  expiry_date: ["유효기간", "유효기한", "유통기한", "유통기간", "사용기한", "사용기간", "만료일", "만료일자", "유효일자", "유효기간만료일", "expiry", "expirydate", "expirationdate", "expdate", "exp"],
  lot_no: ["lot", "lotno", "lotnumber", "로트", "로트번호", "lot번호", "제조번호", "배치번호", "batch", "batchno"],
  manufacturer: ["제조사", "제조원", "제조사명", "제조업체", "제조회사", "메이커", "브랜드", "manufacturer", "maker", "brand"],
  safety_stock: ["안전재고", "안전재고량", "안전재고수량", "최소재고", "최소재고량", "safetystock", "minstock"],
  reorder_qty: ["발주수량", "발주량", "주문수량", "주문량", "기본발주수량", "발주단위수량", "reorderqty", "orderqty"],
  supplier_company: ["거래처", "거래처명", "공급사", "공급사명", "공급업체", "공급업체명", "공급처", "구매처", "구매처명", "구입처", "매입처", "납품업체", "supplier", "suppliername", "vendor"],
  supplier_rep: ["영업사원", "영업담당", "영업담당자", "거래처담당자", "거래처담당", "공급사담당자", "구매처담당자", "담당영업사원", "rep"],
  supplier_phone: ["거래처휴대폰", "거래처연락처", "거래처전화", "거래처전화번호", "공급사연락처", "구매처연락처", "영업사원연락처", "담당자연락처", "담당자휴대폰", "연락처", "전화번호", "전화", "휴대폰", "휴대폰번호", "핸드폰", "핸드폰번호", "phone", "mobile", "tel"],
  supplier_email: ["거래처이메일", "거래처메일", "공급사이메일", "구매처이메일", "담당자이메일", "이메일", "이메일주소", "메일", "메일주소", "email", "emailaddress"],
  memo: ["메모", "비고", "특이사항", "참고사항", "memo", "note", "notes", "remark", "remarks"],
};

// 뜻이 둘 이상인 헤더. 자동으로 연결하지 않고 담당자가 고르게 한다.
const AMBIGUOUS: Record<string, ImportField[]> = {
  수량: ["quantity", "reorder_qty"],
  qty: ["quantity", "reorder_qty"],
  quantity: ["quantity", "reorder_qty"],
  개수: ["quantity", "reorder_qty"],
  적정재고: ["safety_stock", "reorder_qty"],
  적정수량: ["safety_stock", "reorder_qty"],
  최소수량: ["safety_stock", "reorder_qty"],
  기준수량: ["safety_stock", "reorder_qty"],
  담당자: ["supplier_rep", "memo"],
  담당: ["supplier_rep", "memo"],
  담당자명: ["supplier_rep", "memo"],
  업체: ["supplier_company", "manufacturer"],
  업체명: ["supplier_company", "manufacturer"],
  회사: ["supplier_company", "manufacturer"],
  회사명: ["supplier_company", "manufacturer"],
  기한: ["expiry_date", "memo"],
  기간: ["expiry_date", "memo"],
  모델명: ["name", "spec"],
  모델: ["name", "spec"],
  이름: ["name", "supplier_rep"],
  명칭: ["name", "supplier_company"],
};

const LOOKUP = new Map<string, ImportField>(
  (Object.entries(EXACT) as [ImportField, string[]][]).flatMap(([field, words]) => words.map((w) => [w, field] as const)),
);

/** 괄호 설명·공백·기호를 빼고 비교한다. 예: '유효기간(YYYY-MM-DD)' → '유효기간' */
export function normalizeHeader(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^()]*\)|\[[^[\]]*\]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export type ColumnSuggestion = {
  column: number;
  header: string;
  field: ImportField | null;
  /** 비어 있지 않으면 담당자가 골라야 하는 모호한 열 */
  candidates: ImportField[];
};

export function suggestColumns(cells: string[]): ColumnSuggestion[] {
  const out = cells.map((header, i): ColumnSuggestion => {
    const h = normalizeHeader(header);
    return {
      column: i + 1,
      header,
      field: LOOKUP.get(h) ?? null,
      candidates: Object.hasOwn(AMBIGUOUS, h) ? AMBIGUOUS[h] : [],
    };
  });
  // 같은 항목에 열이 둘 이상이면 어느 것도 자동으로 고르지 않는다.
  for (const { key } of IMPORT_FIELDS) {
    const same = out.filter((c) => c.field === key);
    if (same.length > 1) same.forEach((c) => { c.field = null; c.candidates = [key]; });
  }
  return out;
}

/** 아는 헤더가 가장 많이 나온 행. 없으면 값이 두 칸 이상인 첫 행. */
export function suggestHeaderRow(head: { row: number; cells: string[] }[]): number {
  let best = 0;
  let row = 0;
  for (const h of head) {
    const s = suggestColumns(h.cells);
    const fields = new Set(s.flatMap((c) => (c.field ? [c.field] : c.candidates.slice(0, 1))));
    const score = fields.size + (fields.has("name") ? 1 : 0);
    if (score > best && fields.size >= 2) {
      best = score;
      row = h.row;
    }
  }
  return row || head.find((h) => h.cells.filter(Boolean).length >= 2)?.row || head[0]?.row || 1;
}

// ───────── 미리보기 계획 (DB 함수 preview_stock_import 의 반환값) ─────────

export type ImportIssue = { row: number; level: "error" | "warn" | "skip"; message: string };
export type PlanLot = { expiry_date: string | null; lot_no: string | null; before: number; after: number };
export type PlanItem = {
  rows: number[];
  name: string;
  spec: string | null;
  unit: string;
  status: "create" | "update" | "same" | "error";
  changes: { field: string; before: string | null; after: string | null }[];
  supplier: { company: string; is_new: boolean } | null;
  file_quantity: number | null;
  current_quantity: number;
  stock: "initial" | "keep" | "set";
  lots: PlanLot[];
};
export type ImportPlan = {
  hash: string;
  items: PlanItem[];
  issues: ImportIssue[];
  new_suppliers: { company: string; rep_name: string | null; phone: string | null; email: string | null }[];
  counts: {
    rows: number;
    create: number;
    update: number;
    same: number;
    error_items: number;
    error_rows: number;
    excluded_rows: number;
    lots_changed: number;
    blank_quantity: number;
  };
};

export type ImportResult = {
  repeated: boolean;
  created: number;
  updated: number;
  unchanged: number;
  excluded_items: number;
  excluded_rows: number;
  new_suppliers: number;
  lots_changed: number;
  drafted: number;
};
