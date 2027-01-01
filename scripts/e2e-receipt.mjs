// 로컬 Supabase에서 입고 기록(회차·LOT·부분 입고·바코드 연결)을 합성 데이터로 검증하는 스크립트.
// 실행: node scripts/e2e-receipt.mjs   (먼저 npx supabase start)
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const LOCAL = "http://127.0.0.1:54321";
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? LOCAL;
if (URL !== LOCAL) {
  console.error(`로컬 Supabase(${LOCAL})에서만 실행할 수 있습니다.`);
  process.exit(1);
}
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

const mk = () => createClient(LOCAL, KEY, { auth: { persistSession: false } });
const ok = (r, label) => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};
const fails = (r, pattern, label) => {
  assert.ok(r.error, `${label}: 거부되어야 함`);
  assert.match(r.error.message, pattern, label);
  return r.error;
};

async function newClinic(name) {
  const sb = mk();
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@mediflow.test`;
  ok(await sb.auth.signUp({ email, password: "e2e-test-pass-1" }), "signUp");
  const clinicId = ok(
    await sb.rpc("create_clinic", { p_name: name, p_business_no: "", p_phone: "0212345678", p_display_name: "실장" }),
    "create_clinic",
  );
  const supplier = ok(
    await sb.from("suppliers").insert({ clinic_id: clinicId, company: "가상메디칼", phone: "01012345678" }).select().single(),
    "supplier",
  );
  const item = async (itemName, extra = {}) =>
    ok(await sb.from("items").insert({ clinic_id: clinicId, name: itemName, unit: "개", ...extra }).select().single(), itemName);
  const save = (args) =>
    sb.rpc("save_receipt", {
      p_clinic: clinicId, p_request: randomUUID(), p_source: "manual", p_order: null, p_supplier: null,
      p_document_no: null, p_document_date: null, p_note: null, ...args,
    });
  const stock = async (id) => ok(await sb.from("item_stock").select("on_hand, on_order").eq("id", id).single(), "stock");
  // 안전재고 미달 품목으로 발주안을 만들고 승인한다.
  const order = async (...quantities) => {
    const sup = ok(await sb.from("suppliers").insert({ clinic_id: clinicId, company: `발주처-${randomUUID()}`, phone: "01000000000" }).select().single(), "sup");
    const items = [];
    for (const q of quantities) items.push(await item(`품목-${randomUUID()}`, { safety_stock: 1, reorder_qty: q, supplier_id: sup.id }));
    ok(await sb.rpc("generate_order_drafts", { p_clinic: clinicId }), "generate");
    const o = ok(await sb.from("orders").select("id, order_lines(id, item_id, quantity)").eq("supplier_id", sup.id).single(), "order");
    ok(await sb.rpc("save_order_draft", { p_order: o.id, p_lines: o.order_lines, p_note: "", p_approve: true }), "approve");
    return { id: o.id, supplierId: sup.id, items, lines: items.map((i) => o.order_lines.find((l) => l.item_id === i.id)) };
  };
  const orderRow = async (id) =>
    ok(await sb.from("orders").select("status, received_at, remainder_closed_at, order_lines(item_id, quantity, received_quantity, received_lot)").eq("id", id).single(), "orderRow");
  return { sb, clinicId, supplier, item, save, stock, order, orderRow };
}

const c = await newClinic("입고테스트의원");
const { sb } = c;

// 같은 품목 두 LOT
{
  const it = await c.item("두로트");
  const r = ok(await c.save({
    p_supplier: c.supplier.id,
    p_lines: [
      { item_id: it.id, quantity: 3, lot_no: "A1", expiry_date: "2099-01-31", unit_price: 1200.5 },
      { item_id: it.id, quantity: 4, lot_no: " B2 ", expiry_date: "2099-02-28" },
      { item_id: it.id, quantity: 2, lot_no: "A1", expiry_date: "2099-01-31" },
    ],
  }), "direct");
  const lots = ok(await sb.from("stock_lots").select("lot_no, quantity").eq("item_id", it.id).order("lot_no"), "lots");
  assert.deepEqual(lots, [{ lot_no: "A1", quantity: 5 }, { lot_no: "B2", quantity: 4 }]);
  const ledger = ok(await sb.from("receipt_lines").select("quantity, unit_price, unit").eq("receipt_id", r.receipt_id).order("line_no"), "ledger");
  assert.deepEqual(ledger.map((l) => l.quantity), [3, 4, 2], "원장 줄은 입력한 그대로");
  assert.equal(ledger[0].unit_price, 1200.5);
  console.log("✓ 발주 없는 직접 입고: 두 LOT 따로 저장, 원장 줄 보존");

  for (const line of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1.5 }, { quantity: null }, { quantity: 1, unit_price: -5 }])
    fails(await c.save({ p_lines: [{ item_id: it.id, quantity: 5 }, { item_id: it.id, ...line }] }), /2번째 줄/, "잘못된 줄");
  fails(await c.save({ p_lines: [] }), /한 줄 이상/, "빈 입고");
  assert.equal((await c.stock(it.id)).on_hand, 9, "실패한 입고는 일부도 남지 않음");
  assert.equal(ok(await sb.from("receipts").select("id").eq("clinic_id", c.clinicId), "n").length, 1);
  console.log("✓ 잘못된 수량·단가는 전체 거부");
}

// 20개 발주 → 15 → 5
{
  const o = await c.order(20);
  const [it] = o.items;
  assert.equal((await c.stock(it.id)).on_order, 20);
  let r = ok(await c.save({ p_order: o.id, p_lines: [{ item_id: it.id, quantity: 15, lot_no: "L1", expiry_date: "2099-01-01" }] }), "15");
  assert.equal(r.order_status, "sent");
  assert.deepEqual(await c.stock(it.id), { on_hand: 15, on_order: 5 });
  assert.equal(ok(await sb.rpc("generate_order_drafts", { p_clinic: c.clinicId }), "regen"), 0, "대기 수량이 있으면 중복 발주안 없음");
  fails(await sb.rpc("cancel_order", { p_order: o.id }), /남은 수량을 종료/, "부분 입고 후 취소");
  assert.equal((await c.orderRow(o.id)).status, "sent");
  r = ok(await c.save({ p_order: o.id, p_lines: [{ item_id: it.id, quantity: 5, lot_no: "L2", expiry_date: "2099-02-01" }] }), "5");
  assert.equal(r.order_status, "received");
  assert.deepEqual(await c.stock(it.id), { on_hand: 20, on_order: 0 });
  const row = await c.orderRow(o.id);
  assert.equal(row.order_lines[0].received_quantity, 20);
  assert.equal(row.order_lines[0].received_lot, null, "여러 LOT이면 대표 LOT을 만들지 않음");
  assert.equal(row.remainder_closed_at, null);
  const rounds = ok(await sb.from("receipts").select("created_by, receipt_lines(quantity, lot_no, order_line_id)").eq("order_id", o.id).order("created_at"), "rounds");
  assert.deepEqual(rounds.map((x) => [x.receipt_lines[0].quantity, x.receipt_lines[0].lot_no]), [[15, "L1"], [5, "L2"]]);
  assert.ok(rounds.every((x) => x.created_by && x.receipt_lines[0].order_line_id === o.lines[0].id));
  fails(await c.save({ p_order: o.id, p_lines: [{ item_id: it.id, quantity: 1 }], p_allow_over: true }), /진행 중인 발주만/, "완료 후 입고");
  console.log("✓ 20개 발주: 15개 입고 → 5개 대기(취소 불가) → 5개 입고 시 완료, 회차별 LOT 보존");
}

// 잔량 종료
{
  const o = await c.order(10, 4);
  fails(await sb.rpc("close_order_remainder", { p_order: o.id }), /발주 취소/, "미입고 종료");
  ok(await c.save({ p_order: o.id, p_lines: [{ item_id: o.items[0].id, quantity: 7 }] }), "7");
  ok(await sb.rpc("close_order_remainder", { p_order: o.id }), "close");
  const row = await c.orderRow(o.id);
  assert.equal(row.status, "received");
  assert.ok(row.received_at && row.remainder_closed_at);
  assert.equal((await c.stock(o.items[0].id)).on_order, 0);
  assert.equal((await c.stock(o.items[1].id)).on_order, 0);
  fails(await sb.rpc("close_order_remainder", { p_order: o.id }), /이미 처리한/, "두 번 종료");

  const o2 = await c.order(10);
  const r = ok(await c.save({ p_order: o2.id, p_lines: [{ item_id: o2.items[0].id, quantity: 7 }], p_close_remainder: true }), "7+close");
  assert.equal(r.order_status, "received");
  assert.ok((await c.orderRow(o2.id)).remainder_closed_at);
  console.log("✓ 남은 수량 종료: 입고 후 따로, 입고와 함께");
}

// 초과 입고
{
  const o = await c.order(10);
  const [it] = o.items;
  const extra = await c.item("발주에없는품목");
  const request = randomUUID();
  const lines = [{ item_id: it.id, quantity: 8 }, { item_id: it.id, quantity: 4, lot_no: "X" }, { item_id: extra.id, quantity: 1 }];
  const e = fails(await c.save({ p_request: request, p_order: o.id, p_lines: lines }), /초과 입고/, "초과");
  assert.equal(e.hint, "needs_confirmation");
  const { over, duplicates } = JSON.parse(e.details);
  assert.deepEqual(over.map((x) => [x.item_id, x.ordered, x.incoming]).sort(), [[it.id, 10, 12], [extra.id, 0, 1]].sort());
  assert.equal(duplicates.length, 0);
  assert.deepEqual(await c.stock(it.id), { on_hand: 0, on_order: 10 });
  ok(await c.save({ p_request: request, p_order: o.id, p_lines: lines, p_allow_over: true }), "초과 확인");
  assert.deepEqual(await c.stock(it.id), { on_hand: 12, on_order: 0 });
  assert.equal((await c.stock(extra.id)).on_hand, 1);
  assert.equal((await c.orderRow(o.id)).status, "received");
  console.log("✓ 초과 입고·발주에 없는 품목은 확인 후에만 반영");
}

// 중복 확정
{
  const o = await c.order(20);
  const [it] = o.items;
  const args = { p_request: randomUUID(), p_order: o.id, p_lines: [{ item_id: it.id, quantity: 20, lot_no: "D" }] };
  const same = (await Promise.all(Array.from({ length: 6 }, () => c.save(args)))).map((r) => ok(r, "동시 확정"));
  assert.equal(new Set(same.map((r) => r.receipt_id)).size, 1);
  assert.equal(same.filter((r) => !r.replayed).length, 1);
  assert.equal(ok(await c.save(args), "완료 후 반복").receipt_id, same[0].receipt_id);
  assert.deepEqual(await c.stock(it.id), { on_hand: 20, on_order: 0 });

  const direct = { p_request: randomUUID(), p_lines: [{ item_id: it.id, quantity: 1 }] };
  const d = (await Promise.all([c.save(direct), c.save(direct), c.save(direct)])).map((r) => ok(r, "동시 직접 입고"));
  assert.equal(new Set(d.map((r) => r.receipt_id)).size, 1);
  assert.equal((await c.stock(it.id)).on_hand, 21);
  const e = fails(await c.save({ ...direct, p_lines: [{ item_id: it.id, quantity: 2 }] }), /이미 저장된/, "같은 요청 다른 내용");
  assert.equal(e.hint, "already_saved");

  // 서로 다른 담당자가 남은 5개를 동시에 입고하면 한 건만 들어간다.
  const o2 = await c.order(5);
  const race = await Promise.all([1, 2].map(() => c.save({ p_order: o2.id, p_lines: [{ item_id: o2.items[0].id, quantity: 5 }] })));
  assert.equal(race.filter((r) => !r.error).length, 1);
  assert.equal((await c.stock(o2.items[0].id)).on_hand, 5);
  console.log("✓ 같은 확정 요청은 동시·반복 호출에도 한 번만 반영");
}

// 기존 receive_order
{
  const o = await c.order(20, 3);
  const legacy = (a, b) => sb.rpc("receive_order", {
    p_order: o.id,
    p_lines: [{ line_id: o.lines[0].id, quantity: a, expiry_date: "2099-03-01", lot_no: "R2" }, { line_id: o.lines[1].id, quantity: b, expiry_date: null, lot_no: null }],
  });
  ok(await c.save({ p_order: o.id, p_lines: [{ item_id: o.items[0].id, quantity: 15, lot_no: "R1" }] }), "부분");
  fails(await legacy(20, 3), /이미 일부 입고/, "오래된 화면의 전체 수량");
  assert.equal((await c.stock(o.items[0].id)).on_hand, 15);
  ok(await legacy(4, 3), "legacy");
  const row = await c.orderRow(o.id);
  assert.equal(row.status, "received");
  assert.ok(row.remainder_closed_at, "1개 부족한 채 종료");
  assert.equal(row.order_lines.find((l) => l.item_id === o.items[0].id).received_quantity, 19);
  assert.equal((await c.stock(o.items[0].id)).on_hand, 19);
  assert.equal(ok(await sb.from("receipts").select("id").eq("order_id", o.id), "rounds").length, 2);

  // 부분 입고가 없던 발주에서는 기존처럼 초과 수량도 받는다.
  const o2 = await c.order(5);
  ok(await sb.rpc("receive_order", { p_order: o2.id, p_lines: [{ line_id: o2.lines[0].id, quantity: 6, lot_no: "Z" }] }), "legacy over");
  const row2 = await c.orderRow(o2.id);
  assert.deepEqual([row2.status, row2.order_lines[0].received_quantity, row2.order_lines[0].received_lot], ["received", 6, "Z"]);
  console.log("✓ 기존 receive_order: 부분 입고 뒤 누적·기록·종료, 단독 사용 시 기존 동작 유지");
}

// 입고 전 발주는 그대로 취소
{
  const o = await c.order(5);
  ok(await sb.rpc("cancel_order", { p_order: o.id }), "cancel");
  assert.equal((await c.stock(o.items[0].id)).on_order, 0);
  fails(await c.save({ p_order: o.id, p_lines: [{ item_id: o.items[0].id, quantity: 1 }] }), /진행 중인 발주만/, "취소된 발주 입고");
  console.log("✓ 입고 전 발주 취소 가능, 취소한 발주는 입고 불가");
}

// 문서 중복 후보
{
  const it = await c.item("문서품목");
  const doc = { p_supplier: c.supplier.id, p_document_no: "INV-001", p_lines: [{ item_id: it.id, quantity: 1 }] };
  ok(await c.save(doc), "doc1");
  const again = { ...doc, p_request: randomUUID(), p_document_no: " inv- 001" };
  const e = fails(await c.save(again), /중복 문서/, "중복 문서");
  assert.equal(JSON.parse(e.details).duplicates[0].document_no, "INV-001");
  assert.equal((await c.stock(it.id)).on_hand, 1);
  ok(await c.save({ ...again, p_allow_duplicate: true }), "중복 확인 후 저장");
  const s2 = ok(await sb.from("suppliers").insert({ clinic_id: c.clinicId, company: "다른거래처", phone: "01011112222" }).select().single(), "s2");
  ok(await c.save({ ...doc, p_supplier: s2.id }), "다른 거래처의 같은 번호");
  console.log("✓ 같은 거래처·문서번호는 알리고, 확인하면 계속");
}

// 바코드 연결
const bar = await c.item("바코드품목");
{
  const other = await c.item("다른품목");
  const link = (item, relink) => sb.rpc("link_barcode", { p_clinic: c.clinicId, p_code: "08801234567893", p_item: item, ...(relink ? { p_relink: true } : {}) });
  const current = async () => ok(await sb.from("item_barcodes").select("item_id").eq("code", "08801234567893"), "code");
  ok(await link(bar.id), "link");
  ok(await link(bar.id), "같은 연결 반복");
  const e = fails(await link(other.id), /바코드품목에 연결/, "명시 없는 변경");
  assert.equal(e.hint, "barcode_linked");
  assert.equal((await current())[0].item_id, bar.id);
  ok(await link(other.id, true), "relink");
  assert.deepEqual(await current(), [{ item_id: other.id }]);
  console.log("✓ 바코드 연결, 다른 품목으로는 명시할 때만 변경");
}

// 병원 간 격리와 직접 쓰기 금지
{
  const o = await c.order(3);
  const x = await newClinic("다른의원");
  const theirs = await x.item("남의품목");
  const mine = { p_lines: [{ item_id: bar.id, quantity: 1 }] };
  const anon = mk();
  for (const table of ["receipts", "receipt_lines", "item_barcodes"]) {
    assert.ok(ok(await sb.from(table).select("*").eq("clinic_id", c.clinicId), table).length > 0);
    assert.equal(ok(await x.sb.from(table).select("*").eq("clinic_id", c.clinicId), table).length, 0, `${table} 조회 격리`);
    assert.ok((await anon.from(table).select("*")).error, `${table} 익명 조회`);
    const row = ok(await sb.from(table).select("*").eq("clinic_id", c.clinicId).limit(1), table)[0];
    assert.ok((await sb.from(table).insert(row)).error, `${table} 직접 추가`);
    assert.ok((await sb.from(table).update({ clinic_id: x.clinicId }).eq("clinic_id", c.clinicId)).error, `${table} 직접 수정`);
    assert.ok((await sb.from(table).delete().eq("clinic_id", c.clinicId)).error, `${table} 직접 삭제`);
  }
  const before = await c.stock(bar.id);
  // 남의 병원에 저장
  assert.ok((await x.sb.rpc("save_receipt", { p_clinic: c.clinicId, p_request: randomUUID(), p_source: "manual", p_order: null, p_supplier: null, p_document_no: null, p_document_date: null, p_note: null, ...mine })).error);
  // 내 병원에 남의 품목·거래처·발주
  assert.ok((await x.save(mine)).error);
  assert.ok((await x.save({ p_supplier: c.supplier.id, p_lines: [{ item_id: theirs.id, quantity: 1 }] })).error);
  assert.ok((await x.save({ p_order: o.id, p_allow_over: true, p_lines: [{ item_id: theirs.id, quantity: 1 }] })).error);
  for (const who of [x.sb, anon]) {
    assert.ok((await who.rpc("link_barcode", { p_clinic: c.clinicId, p_code: "08801234567893", p_item: bar.id, p_relink: true })).error);
    assert.ok((await who.rpc("close_order_remainder", { p_order: o.id })).error);
    assert.ok((await who.rpc("cancel_order", { p_order: o.id })).error);
    assert.ok((await who.rpc("receive_order", { p_order: o.id, p_lines: [{ line_id: o.lines[0].id, quantity: 3 }] })).error);
  }
  assert.ok((await x.sb.rpc("link_barcode", { p_clinic: x.clinicId, p_code: "1", p_item: bar.id })).error, "남의 품목에 연결");
  ok(await x.sb.rpc("link_barcode", { p_clinic: x.clinicId, p_code: "08801234567893", p_item: theirs.id }), "같은 코드라도 병원별로 연결");
  assert.ok((await anon.rpc("save_receipt", { p_clinic: c.clinicId, p_request: randomUUID(), p_source: "manual", p_order: null, p_supplier: null, p_document_no: null, p_document_date: null, p_note: null, ...mine })).error);
  assert.deepEqual(await c.stock(bar.id), before);
  assert.equal((await c.orderRow(o.id)).status, "sent");
  console.log("✓ 다른 병원·익명 접근 거부, 새 테이블 직접 쓰기 거부");
}

console.log("\n모든 입고 검증 통과");
