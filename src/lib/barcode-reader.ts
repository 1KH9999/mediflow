import type { ReaderOptions, ReadResult } from "zxing-wasm/reader";

/**
 * 카메라 화면 해독기 (zxing-cpp wasm). 카메라를 켤 때만 내려받는다.
 * wasm은 외부 CDN이 아니라 public/vendor 에서 제공한다.
 * zxing-wasm 버전을 올리면 node_modules/zxing-wasm/dist/reader/zxing_reader.wasm 을 새 이름으로 복사하고
 * 아래 경로를 바꾼다. 어긋나면 scripts/test-barcode.mjs 가 실패한다.
 */
export const READER_WASM_PATH = "/vendor/zxing_reader-3.1.9.wasm";

export const READER_OPTIONS: ReaderOptions = {
  formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "DataMatrix", "QRCode"],
  tryHarder: true,
  maxNumberOfSymbols: 4,
  textMode: "Plain", // GS1 구분자(0x1D)를 그대로 받는다
};

/** 해독 결과를 parseBarcode 입력으로 바꾼다. GS1 여부는 심볼로지 식별자로 전한다. */
export function toScanText(result: Pick<ReadResult, "symbologyIdentifier" | "text">) {
  return result.symbologyIdentifier + result.text;
}

export async function loadReader() {
  const { prepareZXingModule, purgeZXingModule, readBarcodes } = await import("zxing-wasm/reader");
  try {
    await prepareZXingModule({
      overrides: { locateFile: (path: string) => (path.endsWith(".wasm") ? READER_WASM_PATH : path) },
      fireImmediately: true,
    });
  } catch (error) {
    purgeZXingModule(); // 실패한 준비 상태를 버려야 다시 시도할 수 있다
    throw error;
  }
  return async (image: ImageData) =>
    (await readBarcodes(image, READER_OPTIONS)).filter((r) => r.isValid && r.text).map(toScanText);
}
