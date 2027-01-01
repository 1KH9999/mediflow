// 바코드 해석·중복 방지·실제 해독(합성 이미지) 테스트. 실행: node scripts/test-barcode.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Node가 TypeScript를 바로 읽도록 "@/..." 경로만 풀어 준다.
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith("@/") ? new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
});

const { parseBarcode, parseGs1Date, isValidGtin } = await import("../src/lib/barcode.ts");
const { createScanGate } = await import("../src/lib/barcode-gate.ts");
const { READER_OPTIONS, READER_WASM_PATH, toScanText } = await import("../src/lib/barcode-reader.ts");

const GS = "\x1d";
const TODAY = new Date("2027-01-01T00:00:00Z");
const EAN = "8801234567893";
const GTIN = "08801234567893";
const parse = (s) => parseBarcode(s, TODAY);
const ok = (s) => {
  const r = parse(s);
  assert.ok(r.ok, r.error);
  return r;
};
const fields = (s) => {
  const { code, lot_no, expiry_date, format } = ok(s).code;
  return [code, lot_no, expiry_date, format];
};

test("확인 숫자", () => {
  assert.ok(isValidGtin(EAN) && isValidGtin(GTIN) && isValidGtin("036000291452") && isValidGtin("96385074"));
  assert.ok(!isValidGtin("8801234567890"));
});

test("같은 품목의 두 LOT는 코드가 같고 LOT·유효기간이 다르다", () => {
  assert.deepEqual(fields(`]d201${GTIN}17280331` + "10LOT-A"), [GTIN, "LOT-A", "2028-03-31", "gs1"]);
  assert.deepEqual(fields(`]d201${GTIN}17290630` + "10LOT-B"), [GTIN, "LOT-B", "2029-06-30", "gs1"]);
});

test("구분 기호와 접두어 표기", () => {
  const want = [GTIN, "AB12", "2028-03-31", "gs1"];
  for (const sep of [GS, "<GS>", "{GS}", "\u241d"]) {
    assert.deepEqual(fields(`01${GTIN}10AB12${sep}17280331`), want);
  }
  for (const head of ["]d2", "]C1", "]Q3", GS, `]C1${GS}`]) {
    assert.deepEqual(fields(`${head}01${GTIN}21SN9${GS}10AB12${GS}17280331\r\n`), want);
  }
  assert.deepEqual(fields(`(01)${GTIN}(17)280331(10)AB12`), want);
  assert.deepEqual(fields(`(01) ${GTIN} (10) AB12 (17) 280331`), want);
  assert.equal(ok(`(01)${GTIN}(10)A(5)B`).code.lot_no, "A(5)B");
  // 수량·중량·내부용 등 다른 AI가 섞여도 지나간다
  assert.deepEqual(fields(`01${GTIN}3103001500` + `11260101` + `30` + `12${GS}240X1${GS}91ZZ${GS}17280331` + "10AB12"), want);
});

test("구분 기호가 빠지면 LOT와 유효기간을 추측하지 않는다", () => {
  const r = ok(`01${GTIN}10ABC12317280331`);
  assert.equal(r.code.lot_no, null);
  assert.equal(r.code.expiry_date, null);
  assert.ok(r.warnings.length);
  // 유효기간이 앞에 있고 LOT가 마지막이면 구분 기호 없이도 명확하다
  assert.deepEqual(fields(`01${GTIN}17280331` + "10ABC123"), [GTIN, "ABC123", "2028-03-31", "gs1"]);
  assert.equal(ok(`01${GTIN}10${"A".repeat(21)}`).code.lot_no, null);
});

test("잘못된 바코드", () => {
  assert.equal(parse("01088012345678901728033110AB").ok, false);
  assert.equal(parse("]d2010880123456789017280331").ok, false);
  assert.equal(parse("8801234567890").ok, false);
  assert.equal(parse(`]C117280331` + "10AB").ok, false); // 상품 코드 없음
  assert.equal(parse("").ok, false);
  const cut = ok(`]d201${GTIN}172803`);
  assert.equal(cut.code.expiry_date, null);
  assert.ok(cut.warnings.length);
  const two = ok(`]d201${GTIN}10A${GS}10B`);
  assert.equal(two.code.lot_no, null);
});

test("날짜: 일자 00, 세기, 없는 날짜", () => {
  assert.equal(parseGs1Date("280200", TODAY), "2028-02-29");
  assert.equal(parseGs1Date("270200", TODAY), "2027-02-28");
  assert.equal(parseGs1Date("270431", TODAY), null);
  assert.equal(parseGs1Date("271301", TODAY), null);
  assert.equal(parseGs1Date("770101", TODAY), "2077-01-01"); // +50
  assert.equal(parseGs1Date("780101", TODAY), "1978-01-01"); // +51
  assert.equal(parseGs1Date("100101", new Date("2061-01-01")), "2110-01-01"); // -51
  const bad = ok(`]d201${GTIN}17271301` + "10AB");
  assert.deepEqual([bad.code.lot_no, bad.code.expiry_date], ["AB", null]);
  assert.ok(bad.warnings.length);
});

test("EAN-13·UPC와 GTIN-14는 같은 연결 키", () => {
  assert.equal(ok(EAN).code.code, GTIN);
  assert.equal(ok(`]E0${EAN}`).code.code, GTIN);
  assert.equal(ok(GTIN).code.code, GTIN);
  assert.equal(ok(`(01)${GTIN}`).code.code, GTIN);
  assert.equal(ok("036000291452").code.code, ok("0036000291452").code.code);
  assert.equal(ok("ABC-001").code.code, "ABC-001");
  assert.equal(ok("20240001").code.code, "20240001");
});

test("카메라 연속 프레임은 한 번, 사라졌다 다시 오면 또 한 번", () => {
  const gate = createScanGate();
  const gs1 = ok(`]d201${GTIN}17280331` + "10A").code;
  let fired = 0;
  let now = 0;
  const run = (codes, ms) => {
    for (const end = now + ms; now < end; now += 150) fired += gate.frame(codes, now).fire.length;
  };
  run([gs1], 5000);
  assert.equal(fired, 1);
  run([], 900); // 잠깐 흔들림
  run([gs1], 1000);
  assert.equal(fired, 1);
  run([], 3000);
  run([gs1], 1000);
  assert.equal(fired, 2);
});

test("한 포장의 일반 바코드와 GS1 바코드는 겹쳐 세지 않고 LOT를 우선한다", () => {
  const plain = ok(EAN).code;
  const lotA = ok(`]d201${GTIN}17280331` + "10A").code;
  const lotB = ok(`]d201${GTIN}17280331` + "10B").code;
  let gate = createScanGate();
  const fired = [];
  fired.push(...gate.frame([plain], 0).fire, ...gate.frame([plain, lotA], 150).fire);
  for (let t = 300; t < 3000; t += 150) fired.push(...gate.frame([plain], t).fire);
  assert.deepEqual(fired.map((c) => c.lot_no), ["A"]);
  assert.deepEqual(gate.frame([lotB], 3000).fire.map((c) => c.lot_no), ["B"]);

  gate = createScanGate();
  gate.frame([plain], 0);
  assert.equal(gate.frame([plain], 600).fire.length, 1);
  const late = gate.frame([lotA], 750);
  assert.deepEqual([late.fire.length, late.lateLot], [0, true]);
});

test("제공하는 wasm이 설치된 zxing-wasm과 같다", () => {
  const hash = (url) => createHash("sha256").update(readFileSync(url)).digest("hex");
  assert.ok(READER_WASM_PATH.startsWith("/") && !READER_WASM_PATH.startsWith("//"));
  assert.equal(
    hash(new URL(`../public${READER_WASM_PATH}`, import.meta.url)),
    hash(new URL("../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url)),
  );
});

test("합성 이미지 해독: GS1 DataMatrix, GS1-128, EAN-13, UPC-A, QR", async () => {
  const reader = await import("zxing-wasm/reader");
  const writer = await import("zxing-wasm/writer");
  const bin = (url) => {
    const b = readFileSync(url);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };
  reader.prepareZXingModule({ overrides: { wasmBinary: bin(new URL(`../public${READER_WASM_PATH}`, import.meta.url)) } });
  writer.prepareZXingModule({
    overrides: { wasmBinary: bin(new URL("../node_modules/zxing-wasm/dist/writer/zxing_writer.wasm", import.meta.url)) },
  });
  const decode = async (text, options) => {
    const made = await writer.writeBarcode(text, { scale: 4, ...options });
    assert.equal(made.error, "");
    const results = await reader.readBarcodes(made.image, READER_OPTIONS);
    assert.equal(results.length, 1, `${options.format} 해독 실패`);
    return fields(toScanText(results[0]));
  };
  const gs1 = `(01)${GTIN}(10)AB12(17)280331`;
  assert.deepEqual(await decode(gs1, { format: "DataMatrix", options: "gs1" }), [GTIN, "AB12", "2028-03-31", "gs1"]);
  assert.deepEqual(await decode(gs1, { format: "Code128", options: "gs1" }), [GTIN, "AB12", "2028-03-31", "gs1"]);
  assert.deepEqual(await decode(EAN, { format: "EAN13" }), [GTIN, null, null, "plain"]);
  assert.deepEqual(await decode("036000291452", { format: "UPCA" }), ["00036000291452", null, null, "plain"]);
  assert.deepEqual(await decode("ITEM-7", { format: "QRCode" }), ["ITEM-7", null, null, "plain"]);
});
