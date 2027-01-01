import type { RecognizeProvider } from "./types";

/** 개발용 합성 결과. 사진을 읽거나 보내지 않으며 운영 환경에서는 선택되지 않는다. */
export const sampleProvider: RecognizeProvider = {
  id: "sample",
  sample: true,
  configured: () => process.env.NODE_ENV !== "production",
  disclosure: [
    "개발용 샘플 모드입니다. 사진을 외부로 보내지 않고, 사진과 관계없는 가상의 결과를 보여 줍니다.",
    "오더루프 서버는 사진 원본을 저장하지 않습니다.",
  ],
  async recognize() {
    return {
      ok: true,
      document: {
        supplier_name: "가상메디칼 (샘플)",
        document_no: "SAMPLE-0001",
        document_date: "2027-01-04",
        lines: [
          {
            name: "샘플 멸균거즈", spec: "10x10cm", quantity: 20, unit: "박스", unit_price: 5000,
            lot_no: "SAMPLE-A", expiry_date: "2029-03-31", uncertain: [],
          },
          {
            name: "샘플 멸균거즈", spec: "10x10cm", quantity: 10, unit: "박스", unit_price: 5000,
            lot_no: "SAMPLE-B", expiry_date: "2029-06-30", uncertain: ["lot_no"],
          },
          {
            name: "샘플 주사기", spec: "5ml", quantity: null, unit: "개", unit_price: 120,
            lot_no: null, expiry_date: null, uncertain: ["quantity"],
          },
        ],
      },
    };
  },
};
