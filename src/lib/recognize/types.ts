import type { RecognizedDocument } from "@/lib/receipt-types";

export type RecognizeImage = { bytes: Uint8Array; mediaType: "image/jpeg" | "image/png" | "image/webp" };

export type ProviderResult = { ok: true; document: RecognizedDocument } | { ok: false; error: string };

/** 인식 제공자. 새 제공자는 이 형태로 만들어 index.ts의 PROVIDERS에 등록한다. */
export type RecognizeProvider = {
  id: string;
  /** 실제 인식이 아닌 합성 결과인지 */
  sample: boolean;
  configured: () => boolean;
  /** 사진을 보내기 전에 사용자에게 보여 주는 안내: 무엇을, 누구에게, 얼마나 보관하는지 */
  disclosure: string[];
  recognize: (image: RecognizeImage, signal?: AbortSignal) => Promise<ProviderResult>;
};

/** 전송 전 화면에 필요한 정보 (비밀값 없음) */
export type RecognizeInfo = { configured: false } | { configured: true; sample: boolean; disclosure: string[] };
