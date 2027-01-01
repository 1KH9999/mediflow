import ExcelJS from "exceljs";

// 표준 양식 만들기 전용. 업로드된 파일 읽기는 import-xlsx.ts / import-parse.ts 참고.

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
  { key: "supplier_email", header: "거래처 이메일", width: 22, example: "order@example.com" },
  { key: "quantity", header: "현재수량", width: 10, example: 15 },
  { key: "expiry_date", header: "유효기간(YYYY-MM-DD)", width: 20, example: "2027-06-30" },
  { key: "lot_no", header: "LOT", width: 14, example: "A12345" },
  { key: "memo", header: "메모", width: 20, example: "" },
] as const;

export async function buildItemTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("품목");
  ws.columns = ITEM_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.getColumn("supplier_phone").numFmt = "@";
  ws.getColumn("expiry_date").numFmt = "@";
  ws.getColumn("lot_no").numFmt = "@";
  ws.addRow(Object.fromEntries(ITEM_COLUMNS.map((c) => [c.key, c.example])));

  const guide = wb.addWorksheet("작성방법");
  [
    "1. '품목' 시트의 예시 행(2행)을 지우고 품목을 한 줄에 하나씩 입력하세요.",
    "2. 품목명은 필수입니다. 같은 품목명+규격이 이미 있으면 정보가 갱신됩니다. 빈 칸은 기존 값을 바꾸지 않습니다.",
    "3. 안전재고: 재고가 이 수량 미만이 되면 발주안이 만들어집니다. 자동으로 발송되지는 않습니다.",
    "4. 발주수량: 발주안에 기본으로 들어갈 수량입니다.",
    "5. 거래처는 휴대폰 번호로 구분하고, 번호가 없으면 이메일로 구분합니다. 없는 거래처면 새로 등록됩니다.",
    "   거래처명만 적으면 이미 등록된 같은 이름의 거래처에 연결합니다.",
    "6. 현재수량: 빈 칸은 '모름', 0은 '없음'으로 구분합니다.",
    "   유효기간이나 LOT이 여러 개면 행을 복사하고 현재수량·유효기간·LOT만 바꾸세요.",
    "7. 이미 등록된 품목의 재고는 그대로 둡니다. 파일에 맞추려면 미리보기에서 따로 선택하세요.",
  ].forEach((t) => guide.addRow([t]));
  guide.getColumn(1).width = 90;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
