// 엑셀 초기 재고 가져오기 검증 (파일 읽기 → 미리보기 → 확정). 합성 데이터만 쓴다.
// 실행: node scripts/e2e-import.mjs   (Node 22.18 이상, 먼저 npx supabase start)
// 중간 실패 검증에만 로컬 DB 컨테이너(supabase_db_mediflow)에 임시 트리거를 만들었다가 지운다.
import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
if (URL_ !== "http://127.0.0.1:54321") {
  console.error(`거부: 로컬 Supabase(http://127.0.0.1:54321)에서만 실행합니다. 현재 대상: ${URL_}`);
  process.exit(1);
}
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

// 앱의 TypeScript 모듈을 그대로 불러온다 (확장자 없는 상대 경로만 보완).
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("./") && ctx.parentURL && !/\.\w+$/.test(spec)) {
      const u = new URL(`${spec}.ts`, ctx.parentURL);
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx);
    }
    return next(spec, ctx);
  },
});
const { suggestColumns, suggestHeaderRow } = await import("../src/lib/import-mapping.ts");
const { inspectWorkbook, parseRows, parseDateText, parsePhone } = await import("../src/lib/import-parse.ts");
const { readWorkbook } = await import("../src/lib/import-xlsx.ts");
const { buildItemTemplate } = await import("../src/lib/excel.ts");

const t0 = Date.now();
const mk = () => createClient(URL_, KEY, { auth: { persistSession: false } });
const ok = (r, label) => {
  if (r.error) throw new Error(`${label}: ${r.error.code} ${r.error.message}`);
  return r.data;
};
const pass = (s) => console.log(`✓ ${s}`);

async function newClinic(name) {
  const sb = mk();
  ok(await sb.auth.signUp({ email: `e2e-import-${randomUUID()}@mediflow.test`, password: "e2e-test-pass-1" }), "signUp");
  const id = ok(await sb.rpc("create_clinic", { p_name: name, p_business_no: "", p_phone: "0212345678", p_display_name: "실장" }), "create_clinic");
  return { sb, id };
}
async function book(fill) {
  const wb = new ExcelJS.Workbook();
  await fill(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
/** 자동 연결 결과를 그대로 쓰는 화면 흐름. extra 로 모호한 열을 지정한다. */
function read(data, extra = {}, monthEnd = false) {
  const sheet = inspectWorkbook(data).find((s) => !s.hidden && s.rowCount);
  const cells = sheet.head.find((h) => h.row === sheet.suggestedHeader).cells;
  const mapping = { ...Object.fromEntries(suggestColumns(cells).filter((c) => c.field).map((c) => [c.field, c.column])), ...extra };
  return { ...parseRows(data, sheet.name, sheet.suggestedHeader, mapping, monthEnd), sheet, mapping };
}
const row = (n, o) => ({
  row: n, name: null, spec: null, unit: null, quantity: null, expiry_date: null, lot_no: null, manufacturer: null, safety_stock: null,
  reorder_qty: null, supplier_company: null, supplier_rep: null, supplier_phone: null, supplier_email: null, memo: null, issues: [], ...o,
});
const preview = (c, rows, options = {}) => c.sb.rpc("preview_stock_import", { p_clinic: c.id, p_rows: rows, p_options: options });
const confirm = (c, rows, options, hash, request = randomUUID(), overwrite = false) =>
  c.sb.rpc("confirm_stock_import", { p_clinic: c.id, p_request: request, p_rows: rows, p_options: options, p_expected: hash, p_confirm_overwrite: overwrite, p_file_name: "test.xlsx" });
const errorsOf = (plan) => plan.issues.filter((i) => i.level === "error");
async function snapshot(c) {
  const out = {};
  for (const t of ["suppliers", "items", "stock_lots", "stock_counts", "orders", "notifications", "stock_imports"])
    out[t] = ok(await c.sb.from(t).select("*").eq("clinic_id", c.id), t).map((r) => JSON.stringify(r)).sort();
  return out;
}
const lotsOf = async (c, name) => {
  const item = ok(await c.sb.from("items").select("id").eq("clinic_id", c.id).eq("name", name).single(), name);
  return ok(await c.sb.from("stock_lots").select("expiry_date, lot_no, quantity").eq("item_id", item.id), "lots")
    .map((l) => `${l.expiry_date}/${l.lot_no}/${l.quantity}`).sort();
};

// ───────── 파일 읽기 ─────────

const sample = await book((wb) => {
  wb.addWorksheet("안내").addRow(["재고 조사표"]);
  wb.worksheets[0].state = "hidden";
  const ws = wb.addWorksheet("2026년 12월 재고");
  ws.addRow(["우리의원 재고 현황"]);
  ws.addRow([]);
  ws.addRow(["비고", "유통기한", "제품명", "LOT NO.", "현 재고", "용량", "구매처", "담당자 연락처", "E-mail", "단위", "최소재고", "발주량", "담당자"]);
  ws.addRow(["냉장", new Date(Date.UTC(2027, 5, 30)), "필러A", "L-001", 5, "1cc", "가상메디", 1012345678, null, "시린지", 10, 20, "김실장"]);
  ws.addRow([null, "2027. 9. 1.", "필러A", "L-002", "1,000", "1cc", "가상메디", "010-1234-5678", null, "시린지", 10, 20, null]);
  ws.addRow([null, "2027년 12월 31일", "거즈", null, 0, null, "메일상사", null, "Order@Example.com", "박스", 3, 5, null]);
  ws.addRow([null, null, "솜", null, null, null, "가상메디", null, null, null, null, null, null]);
  ws.addRow([null, null, "합계", null, { formula: "SUM(E4:E7)", result: 1005 }, null, null, null, null, null, null, null, null]);
  ws.getColumn(2).numFmt = "yyyy-mm-dd";
});
const parsed = read(sample);
assert.equal(parsed.sheet.name, "2026년 12월 재고");
assert.equal(parsed.sheet.suggestedHeader, 3);
assert.deepEqual(parsed.mapping, { memo: 1, expiry_date: 2, name: 3, lot_no: 4, quantity: 5, spec: 6, supplier_company: 7, supplier_phone: 8, supplier_email: 9, unit: 10, safety_stock: 11, reorder_qty: 12 });
const [r4, r5, r6, r7, r8] = parsed.rows;
assert.deepEqual([r4.row, r4.expiry_date, r4.lot_no, r4.quantity, r4.supplier_phone], [4, "2027-06-30", "L-001", 5, "01012345678"]);
assert.deepEqual([r5.expiry_date, r5.quantity], ["2027-09-01", 1000]);
assert.deepEqual([r6.expiry_date, r6.quantity, r6.supplier_email], ["2027-12-31", 0, "order@example.com"]);
assert.equal(r7.quantity, null, "빈 칸은 0이 아니라 null");
assert.equal(r8.issues[0].level, "skip", "합계 행 제외");
assert.ok(!parsed.rows.some((r) => r.issues.some((i) => i.level === "error")));
pass("섞인 열 순서·한글 헤더·헤더 행 추천, 날짜 셀/글자 날짜, 빈 칸과 0 구분, 앞자리 0 복원, 합계 행 제외");

{
  const s = suggestColumns(["품명", "수량", "연락처", "업체명", "LOT", "로트번호"]);
  assert.deepEqual(s.map((c) => c.field), ["name", null, "supplier_phone", null, null, null]);
  assert.deepEqual(s[1].candidates, ["quantity", "reorder_qty"]);
  assert.deepEqual(s[4].candidates, ["lot_no"]);
  assert.equal(suggestHeaderRow([{ row: 1, cells: ["제목"] }, { row: 4, cells: ["규격", "품목명"] }]), 4);
  pass("모호한 열(수량·업체명·LOT 중복)은 자동 연결하지 않고 후보만 제시");
}
{
  for (const [s, d] of [["2027-6-3", "2027-06-03"], ["2027/06/30", "2027-06-30"], ["2027.06.30", "2027-06-30"], ["20270630", "2027-06-30"], ["2027년6월30일", "2027-06-30"], ["27.06.30", "2027-06-30"], ["2027-06-30 00:00:00", "2027-06-30"], ["6/30/2027", "2027-06-30"], ["-", null], ["없음", null]])
    assert.deepEqual([parseDateText(s).date, parseDateText(s).error], [d, undefined], s);
  for (const s of ["2027-02-30", "2027-13-01", "06/07/2027", "내년", "2027-06", "1999-01-01"]) assert.ok(parseDateText(s).error, s);
  assert.equal(parseDateText("2028.02", true).date, "2028-02-29");
  assert.equal(parsePhone("+82 10-1234-5678").phone, "01012345678");
  assert.equal(parsePhone("010-1234-5678 / 02-123-4567").phone, null);
  pass("한국식 날짜 표기 해석, 잘못되거나 불분명한 날짜는 거절");
}
{
  const bad = await book((wb) => {
    const ws = wb.addWorksheet("s");
    ws.addRow(["품목명", "현재수량", "유효기간", "LOT"]);
    ws.addRow(["음수", -1]);
    ws.addRow(["소수", 1.5]);
    ws.addRow(["글자", "15개"]);
    ws.addRow(["날짜", 1, 46568]);
    ws.addRow(["로트", 1, null, new Date(Date.UTC(2027, 0, 1))]);
    ws.addRow(["계산", { formula: "2+3", result: 5 }]);
    ws.addRow(["값없음", { formula: "2+3" }]);
    ws.addRow(["오늘", { formula: "TODAY()-46000", result: 5 }]);
    ws.addRow(["외부", { formula: "[1]Sheet1!A1", result: 5 }]);
    ws.addRow(["오류", { formula: "1/0", result: { error: "#DIV/0!" } }]);
    ws.addRow(["병합1", 7]);
    ws.addRow(["병합2", null]);
    ws.mergeCells("B12:B13");
    ws.addRow([null, 3]);
    ws.getCell("D6").numFmt = "yyyy-mm-dd";
  });
  const { rows, notes } = read(bad);
  const failed = rows.filter((r) => r.issues.some((i) => i.level === "error")).map((r) => r.row);
  assert.deepEqual(failed, [2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14]);
  assert.equal(rows.find((r) => r.row === 7).quantity, 5);
  assert.equal(notes.length, 1);
  pass("음수·소수·숫자 날짜·날짜로 바뀐 LOT·위험한 수식·병합 수량을 행 번호와 함께 거절, 안전한 계산값만 사용");
}
{
  // 작은 압축 파일이 크게 풀리는 경우와 크기를 속인 경우
  const zip = (files) => {
    const parts = [], dir = [];
    let at = 0;
    for (const [name, text] of files) {
      const n = Buffer.from(name), z = deflateRawSync(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(10, 22); h.writeUInt16LE(n.length, 26);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(10, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
      parts.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
    }
    const d = Buffer.concat(dir), e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, d, e]);
  };
  const pkg = (sheet) => zip([
    ["xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="a" r:id="r1"/></sheets></workbook>'],
    ["xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/a.xml"/></Relationships>'],
    ["xl/worksheets/a.xml", sheet],
  ]);
  const bomb = pkg(Buffer.alloc(200 * 1024 * 1024, 32));
  assert.ok(bomb.length < 900 * 1024);
  assert.match(readWorkbook(bomb)[0].error, /너무 큽니다/);
  const many = Array.from({ length: 6000 }, (_, i) => `<row r="${i + 1}"><c><v>1</v></c></row>`).join("");
  assert.match(readWorkbook(pkg(`<worksheet><sheetData>${many}</sheetData></worksheet>`))[0].error, /행이 너무 많습니다/);
  assert.match(readWorkbook(pkg('<!DOCTYPE a [<!ENTITY x "y">]><worksheet/>'))[0].error, /지원하지 않는/);
  const huge = pkg('<worksheet><sheetData><row r="1"><c><v>1</v></c></row></sheetData><mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells></worksheet>');
  assert.equal(readWorkbook(huge)[0].rows.size, 1);
  assert.throws(() => readWorkbook(Buffer.from("not a zip file at all, really")), /\.xlsx/);
  pass(`압축 폭탄(${Math.round(bomb.length / 1024)}KB → 200MB)·행 과다·DTD·거대한 병합 범위 방어`);
}
{
  const tpl = new Uint8Array(await buildItemTemplate());
  const t = read(tpl);
  assert.equal(Object.keys(t.mapping).length, 14, "표준 양식의 모든 열이 자동 연결");
  assert.ok(t.rows[0].issues.some((i) => i.message.includes("예시 행")));
  pass("표준 양식(LOT·이메일 열 포함) 자동 연결, 예시 행 등록 방지");
}

// ───────── DB ─────────

const A = await newClinic("가져오기의원");
const B = await newClinic("다른의원");
const opts = { create_drafts: true };

let before = await snapshot(A);
let plan = ok(await preview(A, parsed.rows, opts), "preview");
assert.deepEqual([plan.counts.create, plan.counts.update, plan.counts.excluded_rows, plan.new_suppliers.length], [3, 0, 1, 2]);
assert.deepEqual(errorsOf(plan), []);
assert.deepEqual(await snapshot(A), before);
pass("미리보기·취소는 DB를 바꾸지 않음");

const request = randomUUID();
const attempts = await Promise.all(Array.from({ length: 4 }, () => confirm(A, parsed.rows, opts, plan.hash, request)));
const results = attempts.map((r) => ok(r, "confirm"));
assert.equal(results.filter((r) => !r.repeated).length, 1, "동시 확정 중 한 번만 반영");
assert.deepEqual({ ...results.find((r) => !r.repeated) }, { repeated: false, created: 3, updated: 0, unchanged: 0, excluded_items: 0, excluded_rows: 1, new_suppliers: 2, lots_changed: 2, drafted: 1 });
assert.equal(ok(await confirm(A, parsed.rows, opts, plan.hash, request), "repeat").repeated, true);
assert.deepEqual(await lotsOf(A, "필러A"), ["2027-06-30/L-001/5", "2027-09-01/L-002/1000"]);
assert.ok((await confirm(A, parsed.rows.slice(0, 2), opts, plan.hash, request)).error, "같은 요청 번호에 다른 내용은 거절");
pass("확정 결과 건수, 같은 품목의 로트 구분, 동시·반복 확정에도 한 번만 반영");

{
  const sup = ok(await A.sb.from("suppliers").select("company, phone, email, preferred_channel").eq("clinic_id", A.id).order("company"), "sup");
  assert.deepEqual(sup, [
    { company: "가상메디", phone: "01012345678", email: null, preferred_channel: "alimtalk" },
    { company: "메일상사", phone: null, email: "order@example.com", preferred_channel: "email" },
  ]);
  const cotton = ok(await A.sb.from("items").select("unit, safety_stock, suppliers(company)").eq("clinic_id", A.id).eq("name", "솜").single(), "솜");
  assert.deepEqual(cotton, { unit: "개", safety_stock: 0, suppliers: { company: "가상메디" } });
  const counts = ok(await A.sb.from("stock_counts").select("note, stock_count_lines(quantity_before, quantity_after)").eq("clinic_id", A.id), "counts");
  assert.equal(counts.length, 1);
  assert.deepEqual(counts[0].stock_count_lines.map((l) => [l.quantity_before, l.quantity_after]).sort(), [[0, 1000], [0, 5]]);
  const orders = ok(await A.sb.from("orders").select("status, sent_at").eq("clinic_id", A.id), "orders");
  assert.deepEqual(orders, [{ status: "draft", sent_at: null }]);
  assert.equal(ok(await A.sb.from("notifications").select("id").eq("clinic_id", A.id), "noti").length, 0);
  pass("이메일 전용 거래처는 email 채널, 실사 기록 저장, 부족 품목은 발주안까지만 (발송 없음)");
}

{
  // 전화와 이메일이 모두 있으면 alimtalk, 이미 등록된 거래처의 발송 방식은 그대로
  const c = await newClinic("채널의원");
  ok(await c.sb.from("suppliers").insert({ clinic_id: c.id, company: "기존상사", phone: "01055556666", preferred_channel: "manual" }), "existing");
  const rows = [
    row(2, { name: "가", supplier_company: "둘다상사", supplier_phone: "01077778888", supplier_email: "both@example.com" }),
    row(3, { name: "나", supplier_company: "기존상사", supplier_phone: "01055556666", supplier_email: "new@example.com" }),
  ];
  ok(await confirm(c, rows, {}, ok(await preview(c, rows), "channel").hash), "channel confirm");
  assert.deepEqual(ok(await c.sb.from("suppliers").select("company, email, preferred_channel").eq("clinic_id", c.id).order("company"), "channels"), [
    { company: "기존상사", email: null, preferred_channel: "manual" },
    { company: "둘다상사", email: "both@example.com", preferred_channel: "alimtalk" },
  ]);
  pass("전화가 있는 새 거래처는 alimtalk, 기존 거래처의 발송 방식과 정보는 유지");
}

// 기존 재고 보존, 빈 칸 보존
const again = [row(2, { name: "필러A", spec: "1cc", quantity: 7, expiry_date: "2027-06-30", lot_no: "L-001", reorder_qty: 30 })];
plan = ok(await preview(A, again), "keep");
assert.deepEqual([plan.items[0].stock, plan.items[0].current_quantity, plan.items[0].changes.map((c) => c.field)], ["keep", 1005, ["발주수량"]]);
ok(await confirm(A, again, {}, plan.hash), "keep confirm");
assert.deepEqual(await lotsOf(A, "필러A"), ["2027-06-30/L-001/5", "2027-09-01/L-002/1000"]);
{
  const it = ok(await A.sb.from("items").select("unit, safety_stock, reorder_qty, memo").eq("clinic_id", A.id).eq("name", "필러A").single(), "it");
  assert.deepEqual(it, { unit: "시린지", safety_stock: 10, reorder_qty: 30, memo: "냉장" });
}
pass("기존 품목은 수량 유지, 빈 칸은 기존 값을 덮어쓰지 않음");

// 기존 재고 맞추기 (별도 선택 + 확인)
const over = { overwrite_stock: true };
plan = ok(await preview(A, again, over), "over");
assert.deepEqual(plan.items[0].lots.map((l) => [l.lot_no, l.before, l.after]), [["L-001", 5, 7], ["L-002", 1000, 0]]);
assert.match((await confirm(A, again, over, plan.hash)).error.message, /확인/);
// 미리보기 뒤에 재고가 바뀐 경우
{
  const lot = ok(await A.sb.from("stock_lots").select("id, item_id").eq("clinic_id", A.id).eq("lot_no", "L-001").single(), "lot");
  ok(await A.sb.rpc("save_stock_count", { p_clinic: A.id, p_lines: [{ item_id: lot.item_id, lot_id: lot.id, quantity: 4 }] }), "count");
  const stale = await confirm(A, again, over, plan.hash, randomUUID(), true);
  assert.equal(stale.error?.code, "PT409");
  assert.deepEqual(await lotsOf(A, "필러A"), ["2027-06-30/L-001/4", "2027-09-01/L-002/1000"]);
  pass("미리보기 이후 재고가 바뀌면 거절");
}
plan = ok(await preview(A, again, over), "over2");
ok(await confirm(A, again, over, plan.hash, randomUUID(), true), "over confirm");
assert.deepEqual(await lotsOf(A, "필러A"), ["2027-06-30/L-001/7"]);
assert.equal(ok(await A.sb.from("items").select("id").eq("clinic_id", A.id), "items").length, 3, "파일에 없는 품목 유지");
{
  // LOT·유효기간 없이 합계만 있는 파일: 하나뿐인 로트에는 맞추고, 여러 로트면 건드리지 않는다.
  const total = [row(2, { name: "필러A", spec: "1cc", quantity: 9 })];
  let p = ok(await preview(A, total, over), "single");
  assert.deepEqual(p.items[0].lots, [{ expiry_date: "2027-06-30", lot_no: "L-001", before: 7, after: 9 }]);
  const two = [row(2, { name: "로트둘", quantity: 1, lot_no: "a" }), row(3, { name: "로트둘", quantity: 2, lot_no: "b" })];
  ok(await confirm(A, two, {}, ok(await preview(A, two), "two").hash), "two");
  p = ok(await preview(A, [row(2, { name: "로트둘", quantity: 9 })], over), "multi");
  assert.equal(p.items[0].stock, "keep");
  assert.ok(p.issues.some((i) => i.level === "warn" && i.message.includes("여러 로트")));
  // 0은 명시적으로 비운 것으로 본다.
  p = ok(await preview(A, [row(2, { name: "로트둘", quantity: 0 })], over), "zero");
  assert.deepEqual(p.items[0].lots.map((l) => l.after), [0, 0]);
}
pass("기존 재고 맞추기는 선택·확인 후에만, 로트별 전후 표시, 파일에 없는 품목 유지");

// 중복·단위 충돌·거래처 규칙
{
  const rows = [
    row(2, { name: "새것", unit: "개", quantity: 1, lot_no: "x" }),
    row(3, { name: "새것", unit: "개", quantity: 2, lot_no: "x" }),
    row(4, { name: "단위", unit: "개", quantity: 1, lot_no: "1" }),
    row(5, { name: "단위", unit: "박스", quantity: 1, lot_no: "2" }),
    row(6, { name: "필러A", spec: "1cc", unit: "박스" }),
    row(7, { name: "모름", supplier_company: "없는회사" }),
    row(8, { name: "정상", quantity: 3, supplier_company: "가상메디" }),
    row(9, { name: "전화", supplier_company: "다른이름", supplier_phone: "01012345678" }),
  ];
  const p = ok(await preview(A, rows), "conflict");
  assert.deepEqual(errorsOf(p).map((i) => i.row), [3, 5, 6, 7]);
  assert.equal(p.items.find((i) => i.name === "전화").supplier.company, "가상메디");
  assert.equal(p.new_suppliers.length, 0);
  const s0 = await snapshot(A);
  assert.ok((await confirm(A, rows, {}, p.hash)).error, "오류가 있으면 전체 거절");
  assert.deepEqual(await snapshot(A), s0);
  const ex = { exclude_errors: true, skip_unknown_supplier: true };
  const p2 = ok(await preview(A, rows, ex), "exclude");
  const r = ok(await confirm(A, rows, ex, p2.hash), "exclude confirm");
  assert.deepEqual([r.created, r.excluded_items, r.excluded_rows], [3, 3, 5]);
  pass("중복·단위 충돌(파일 안/기존)·미등록 거래처를 행 번호로 보고, 제외 선택 시 건수 일치");
}

// 중간 실패 → 전체 취소
{
  const psql = (sql) => execFileSync("docker", ["exec", "-i", "supabase_db_mediflow", "psql", "-q", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: ["pipe", "pipe", "pipe"] });
  const mark = `FAIL-${randomUUID()}`;
  const rows = [
    row(2, { name: "먼저저장", quantity: 1, supplier_company: "롤백상사", supplier_phone: "01000001111" }),
    row(3, { name: "나중실패", quantity: 1, lot_no: mark }),
  ];
  const p = ok(await preview(A, rows), "fail preview");
  const s0 = await snapshot(A);
  const id = randomUUID();
  try {
    psql(`create function public.e2e_import_fail() returns trigger language plpgsql as $$ begin raise exception 'e2e 강제 실패'; end $$;
      create trigger e2e_import_fail before insert on public.stock_count_lines for each row when (new.lot_no = '${mark}') execute function public.e2e_import_fail();`);
    assert.match((await confirm(A, rows, {}, p.hash, id)).error.message, /강제 실패/);
  } finally {
    psql("drop trigger if exists e2e_import_fail on public.stock_count_lines; drop function if exists public.e2e_import_fail();");
  }
  assert.deepEqual(await snapshot(A), s0, "거래처·품목·재고가 하나도 남지 않아야 함");
  assert.equal(ok(await confirm(A, rows, {}, p.hash, id), "retry").repeated, false, "같은 요청으로 다시 시도하면 반영");
  pass("중간 실패 시 전부 취소되고 같은 요청으로 재시도 가능");
}

// 병원 격리
{
  const rows = [row(2, { name: "침입", quantity: 1 })];
  assert.equal((await B.sb.rpc("preview_stock_import", { p_clinic: A.id, p_rows: rows })).error?.code, "42501");
  assert.equal((await confirm({ sb: B.sb, id: A.id }, rows, {}, "x")).error?.code, "42501");
  assert.ok((await mk().rpc("preview_stock_import", { p_clinic: A.id, p_rows: rows })).error, "비회원 거절");
  assert.equal(ok(await B.sb.from("stock_imports").select("request_id"), "imports").length, 0);
  assert.ok((await A.sb.from("stock_imports").insert({ clinic_id: A.id, request_id: randomUUID(), payload_hash: "x", result: {} })).error, "직접 쓰기 거절");
  const p = ok(await preview(B, [row(2, { name: "필러A", spec: "1cc", supplier_company: "가상메디" })], { skip_unknown_supplier: true }), "B");
  assert.deepEqual([p.items[0].status, p.items[0].supplier], ["create", null], "다른 병원의 품목·거래처와 연결되지 않음");
  pass("다른 병원·비회원 접근 거절, 직접 쓰기 거절");
}

// 화면을 거치지 않은 잘못된 값
for (const bad of [{ quantity: -1 }, { quantity: 1, expiry_date: "2027-6-1" }, { supplier_phone: "abc" }, { reorder_qty: 0 }])
  assert.ok((await preview(B, [row(2, { name: "x", ...bad })])).error, JSON.stringify(bad));
assert.ok((await preview(B, Array.from({ length: 2001 }, (_, i) => row(i + 2, { name: `x${i}` })))).error);
pass("서버에서도 값 범위와 행 수를 다시 검사");

// 최대 행 수
{
  const data = await book((wb) => {
    const ws = wb.addWorksheet("s");
    ws.addRow(["품목명", "규격", "현재수량", "유효기간", "LOT", "안전재고", "거래처명", "연락처"]);
    for (let i = 0; i < 2000; i++) ws.addRow([`품목${i}`, "1cc", i, new Date(Date.UTC(2028, 0, 1 + (i % 300))), `L${i}`, 5, `회사${i % 200}`, `010${String(i % 200).padStart(8, "0")}`]);
  });
  const t = Date.now();
  const { rows } = read(data);
  const t1 = Date.now();
  const p = ok(await preview(B, rows, opts), "big preview");
  const t2 = Date.now();
  const r = ok(await confirm(B, rows, opts, p.hash), "big confirm");
  assert.deepEqual([r.created, r.lots_changed, r.new_suppliers], [2000, 1999, 200]);
  pass(`2,000행: 읽기 ${t1 - t}ms, 미리보기 ${t2 - t1}ms, 확정 ${Date.now() - t2}ms (파일 ${Math.round(data.length / 1024)}KB)`);
}

console.log(`\n모든 검증 통과 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
