// 사진 인식 제공자 테스트. fetch를 모의 함수로 바꿔 실제 API는 호출하지 않는다.
// 실행: node scripts/test-recognize.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, mock, test } from "node:test";

const src = new URL("../src/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(`${src}${specifier.slice(2)}.ts`, context);
    if (specifier.startsWith("./") && context.parentURL?.startsWith(src)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { recognizeImage, recognizeInfo, selectProvider, sniffImage } = await import("../src/lib/recognize/index.ts");

const KEY = "test-key-not-real";
const image = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mediaType: "image/jpeg" };
const line = (v = {}) => ({
  name: "가상 거즈", spec: "10x10", quantity: 20, unit: "박스", unit_price: 5000,
  lot_no: null, expiry_date: null, uncertain: [], ...v,
});
const doc = (lines, v = {}) => ({ supplier_name: "가상메디칼", document_no: "T-1", document_date: "2027-01-04", lines, ...v });

let calls;
let logs;
const respond = (fn) => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return fn(init);
  };
};
const message = (text, stop_reason = "end_turn") =>
  Response.json({ stop_reason, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] });
const withDoc = (d) => respond(() => message(JSON.stringify(d)));

beforeEach(() => {
  calls = [];
  logs = [];
  mock.method(console, "error", (...args) => logs.push(args.join(" ")));
  process.env.NODE_ENV = "production";
  process.env.ANTHROPIC_API_KEY = KEY;
  delete process.env.RECOGNIZE_PROVIDER;
  delete process.env.RECOGNIZE_CLAUDE_MODEL;
  respond(() => assert.fail("호출되면 안 됨"));
});
afterEach(() => mock.restoreAll());

test("정상: 요청 형식과 두 LOT 결과", async () => {
  withDoc(doc([line({ lot_no: "A", expiry_date: "2028-03-31" }), line({ lot_no: "B", expiry_date: "2028-06-30", uncertain: ["lot_no"] })]));
  const r = await recognizeImage(image);
  assert.equal(r.status, "ok");
  assert.deepEqual([r.provider, r.sample], ["claude", false]);
  assert.deepEqual(r.document.lines.map((l) => [l.lot_no, l.expiry_date, l.uncertain]), [
    ["A", "2028-03-31", []],
    ["B", "2028-06-30", ["lot_no"]],
  ]);
  const { url, init } = calls[0];
  const body = JSON.parse(init.body);
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.headers["x-api-key"], KEY);
  assert.equal(body.model, "claude-opus-5-6");
  assert.equal(body.output_config.format.type, "json_schema");
  assert.deepEqual(body.messages[0].content[0].source, { type: "base64", media_type: "image/jpeg", data: "/9j/4A==" });
});

test("모델은 환경변수로 바꿀 수 있다", async () => {
  process.env.RECOGNIZE_CLAUDE_MODEL = "other-model";
  withDoc(doc([line()]));
  await recognizeImage(image);
  assert.equal(JSON.parse(calls[0].init.body).model, "other-model");
});

test("잘못된 값은 비우고 확인 대상으로 표시한다", async () => {
  withDoc(
    doc([line({ quantity: -3, expiry_date: "2028-02-30", unit: "x".repeat(31), uncertain: ["bogus"] }), line({ quantity: 1.5 }), { ...line(), name: null, spec: null, quantity: null, unit: null, unit_price: null }], {
      document_date: "2027-13-01",
    }),
  );
  const { document } = await recognizeImage(image);
  assert.equal(document.document_date, null);
  assert.equal(document.lines.length, 2);
  const [bad, missing] = document.lines;
  assert.deepEqual([bad.quantity, bad.expiry_date, bad.unit], [null, null, null]);
  assert.deepEqual(bad.uncertain.sort(), ["expiry_date", "quantity", "unit"]);
  assert.deepEqual(missing.uncertain, ["quantity"]);
});

const failed = async (pattern) => {
  const r = await recognizeImage(image);
  assert.equal(r.status, "failed");
  assert.match(r.error, pattern);
  assert.ok(!/[A-Za-z]{4,}/.test(r.error), r.error);
  return r;
};

test("형식이 깨진 응답", async () => {
  for (const text of ["{잘린 SECRET", JSON.stringify({ lines: "x" }), JSON.stringify(doc([line({ quantity: "20" })])), JSON.stringify(doc(Array(201).fill(line())))]) {
    respond(() => message(text));
    await failed(/인식 결과를 읽지 못했습니다/);
  }
  respond(() => new Response("<html>"));
  await failed(/인식 결과를 읽지 못했습니다/);
  assert.ok(!logs.join().includes("SECRET"));
});

test("품목 없음, 거절, 길이 초과, 스키마 실패", async () => {
  withDoc(doc([]));
  await failed(/품목을 찾지 못했습니다/);
  respond(() => Response.json({ stop_reason: "refusal", content: [] }));
  await failed(/인식할 수 없습니다/);
  respond(() => message('{"lines":[', "max_tokens"));
  await failed(/나누어/);
  respond(() => message(JSON.stringify(doc([line()])), "schema_enforcement_failed"));
  await failed(/인식하지 못했습니다/);
});

test("401, 429, 529", async () => {
  for (const [status, pattern] of [[401, /설정에 문제/], [429, /요청이 많습니다/], [529, /일시적으로/]]) {
    respond(() => Response.json({ error: { message: `SECRET ${KEY}` } }, { status }));
    await failed(pattern);
  }
  assert.ok(!logs.join().includes("SECRET") && !logs.join().includes(KEY));
});

test("시간 초과, 취소, 연결 실패", async () => {
  const hang = (init) =>
    new Promise((_, reject) => {
      if (init.signal.aborted) reject(init.signal.reason);
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  let asked;
  const timer = mock.method(AbortSignal, "timeout", (ms) => {
    asked = ms;
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException("t", "TimeoutError")), 20);
    return c.signal;
  });
  respond(hang);
  await failed(/시간이 초과/);
  assert.equal(asked, 100_000);
  timer.mock.restore();

  const cancel = new AbortController();
  setTimeout(() => cancel.abort(), 20);
  assert.match((await recognizeImage(image, cancel.signal)).error, /취소/);

  respond(() => Promise.reject(new TypeError("fetch failed")));
  await failed(/연결하지 못했습니다/);
});

test("키가 없으면 운영은 미설정, 개발은 샘플 표시", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await recognizeImage(image), { status: "unconfigured" });
  assert.deepEqual(recognizeInfo(), { configured: false });
  process.env.RECOGNIZE_PROVIDER = "sample";
  assert.equal(selectProvider(), null);

  process.env.NODE_ENV = "development";
  for (const name of ["", "sample", "없는제공자"]) {
    process.env.RECOGNIZE_PROVIDER = name;
    const r = await recognizeImage(image);
    assert.deepEqual([r.status, r.sample, r.provider], ["ok", true, "sample"]);
  }
  assert.equal(calls.length, 0);
});

test("이미지 형식은 내용으로 확인한다", () => {
  const b = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  assert.equal(sniffImage(image.bytes), "image/jpeg");
  assert.equal(sniffImage(b("\x89PNG\r\n\x1a\n...")), "image/png");
  assert.equal(sniffImage(b("RIFF1234WEBPVP8 ")), "image/webp");
  for (const s of ["", "%PDF-1.7", "<svg/>", "GIF89a", "RIFF1234WAVE"]) assert.equal(sniffImage(b(s)), null);
});
