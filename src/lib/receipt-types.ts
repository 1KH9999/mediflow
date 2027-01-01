// 입고 화면(수동·사진·바코드)이 함께 쓰는 규약.

export type ReceiptSource = "manual" | "photo" | "barcode";

/** 사진 인식 결과 한 줄. 문서에 없는 값은 null이며 추측하지 않는다. */
export type RecognizedLine = {
  name: string;
  spec: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  lot_no: string | null;
  expiry_date: string | null; // YYYY-MM-DD
  /** 담당자가 확인해야 하는 필드 이름 */
  uncertain: string[];
};

export type RecognizedDocument = {
  supplier_name: string | null;
  document_no: string | null;
  document_date: string | null; // YYYY-MM-DD
  lines: RecognizedLine[];
};

export type RecognizeResult =
  | { status: "ok"; document: RecognizedDocument; provider: string; sample: boolean }
  | { status: "unconfigured" }
  | { status: "failed"; error: string };

/** 바코드 한 번 스캔한 결과. */
export type ScannedCode = {
  raw: string;
  /** 품목 연결에 쓰는 키. GS1이면 14자리 GTIN, 아니면 원문 코드 */
  code: string;
  format: "gs1" | "plain";
  lot_no: string | null;
  expiry_date: string | null; // YYYY-MM-DD
};
