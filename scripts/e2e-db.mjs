// 로컬 Supabase에서 핵심 흐름(가입→병원→거래처/품목→실사→발주안→승인→거래처 확인→입고)을 검증하는 스크립트.
// 실행: node scripts/e2e-db.mjs   (먼저 npx supabase start)
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

const mk = () => createClient(URL, KEY, { auth: { persistSession: false } });
const ok = (r, label) => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};

async function newClinic(name) {
  const sb = mk();
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@mediflow.test`;
  ok(await sb.auth.signUp({ email, password: "e2e-test-pass-1" }), "signUp");
  const clinicId = ok(
    await sb.rpc("create_clinic", { p_name: name, p_business_no: "", p_phone: "0212345678", p_display_name: "실장" }),
    "create_clinic",
  );
  return { sb, clinicId };
}

const { sb, clinicId } = await newClinic("테스트피부과");
console.log("✓ 가입 + 병원 생성");

const sup = ok(
  await sb.from("suppliers").insert({ clinic_id: clinicId, company: "OO메디칼", rep_name: "홍과장", phone: "01012345678" }).select().single(),
  "supplier",
);
const [filler, rejuran] = ok(
  await sb
    .from("items")
    .insert([
      { clinic_id: clinicId, name: "필러A", spec: "1cc", unit: "시린지", safety_stock: 10, reorder_qty: 20, supplier_id: sup.id },
      { clinic_id: clinicId, name: "리쥬란 힐러", spec: "2cc", unit: "시린지", safety_stock: 5, reorder_qty: 10, supplier_id: sup.id },
      { clinic_id: clinicId, name: "거래처없음", unit: "개", safety_stock: 5, reorder_qty: 3 },
    ])
    .select()
    .order("name"),
  "items",
).sort((a, b) => ["필러A", "리쥬란 힐러", "거래처없음"].indexOf(a.name) - ["필러A", "리쥬란 힐러", "거래처없음"].indexOf(b.name));
console.log("✓ 거래처/품목 등록");

// 실사 1: 필러 두 로트(합 8 < 10 → 부족), 리쥬란 6(충분), 거래처없음 0
let drafted = ok(
  await sb.rpc("save_stock_count", {
    p_clinic: clinicId,
    p_lines: [
      { item_id: filler.id, lot_id: null, expiry_date: "2027-01-31", lot_no: "A1", quantity: 5 },
      { item_id: filler.id, lot_id: null, expiry_date: "2026-12-10", lot_no: null, quantity: 3 },
      { item_id: rejuran.id, lot_id: null, expiry_date: "2027-05-01", lot_no: null, quantity: 6 },
    ],
    p_note: "첫 실사",
  }),
  "count1",
);
assert.equal(drafted, 1, "필러만 발주안에 올라가야 함");
let stock = ok(await sb.from("item_stock").select("name, on_hand, on_order").eq("clinic_id", clinicId), "stock");
assert.equal(stock.find((s) => s.name === "필러A").on_hand, 8);
assert.equal(stock.find((s) => s.name === "필러A").on_order, 20);
console.log("✓ 실사 저장 → 필러 부족분 발주안 생성 (리쥬란/거래처없음 제외)");

// 실사 2: 리쥬란도 부족 → 같은 거래처의 기존 draft에 합쳐져야 함, 필러는 중복 X
const lots = ok(await sb.from("stock_lots").select("id, item_id, quantity").eq("item_id", rejuran.id), "lots");
drafted = ok(
  await sb.rpc("save_stock_count", {
    p_clinic: clinicId,
    p_lines: [{ item_id: rejuran.id, lot_id: lots[0].id, quantity: 2 }],
  }),
  "count2",
);
assert.equal(drafted, 1);
const drafts = ok(await sb.from("orders").select("id, status, confirm_token, order_lines(id, item_id, quantity)").eq("clinic_id", clinicId), "orders");
assert.equal(drafts.length, 1, "같은 거래처 발주안은 하나로 합쳐져야 함");
assert.equal(drafts[0].order_lines.length, 2);
console.log("✓ 두 번째 실사 → 같은 거래처 발주안에 합쳐짐, 중복 없음");

// 다른 병원은 이 병원 데이터에 접근 불가 (RLS)
const other = await newClinic("다른병원");
const peek = ok(await other.sb.from("orders").select("id").eq("clinic_id", clinicId), "peek");
assert.equal(peek.length, 0);
const hack = await other.sb.rpc("save_stock_count", { p_clinic: clinicId, p_lines: [] });
assert.ok(hack.error, "다른 병원 실사 저장은 거부되어야 함");
console.log("✓ 다른 병원 데이터 격리 (RLS)");

// draft 상태에서는 토큰 조회 불가
const order = drafts[0];
const anon = mk();
assert.equal(ok(await anon.rpc("get_order_by_token", { p_token: order.confirm_token }), "tok0"), null);

// 승인 → sent
const approval = { p_order: order.id, p_note: "", p_lines: order.order_lines, p_approve: true };
assert.ok((await sb.from("orders").update({ status: "sent" }).eq("id", order.id)).error);
assert.ok((await other.sb.rpc("save_order_draft", approval)).error);
assert.ok((await sb.rpc("save_order_draft", { ...approval, p_lines: [] })).error);
ok(await sb.rpc("save_order_draft", approval), "approve");
assert.ok((await sb.rpc("save_order_draft", approval)).error);
const request = { p_order: order.id, p_previous: null, p_phone: sup.phone, p_body: "test" };
const attempts = await Promise.all([sb.rpc("claim_order_message", request), sb.rpc("claim_order_message", request)]);
assert.equal(attempts.filter(a => !a.error).length, 1, JSON.stringify(attempts));
const attempt = attempts.find(a => !a.error).data;
ok(await sb.rpc("finish_order_message", { p_attempt: attempt, p_status: "skipped", p_error: "no test delivery" }), "finish");
assert.ok((await sb.rpc("claim_order_message", { ...request, p_previous: attempt })).error);
const pub = ok(await anon.rpc("get_order_by_token", { p_token: order.confirm_token }), "tok1");
assert.equal(pub.clinic_name, "테스트피부과");
assert.equal(pub.lines.length, 2);
assert.equal(ok(await anon.rpc("confirm_order_by_token", { p_token: order.confirm_token }), "confirm"), true);
assert.equal(ok(await anon.rpc("confirm_order_by_token", { p_token: order.confirm_token }), "confirm2"), false);
console.log("✓ 승인 후 거래처가 링크로 조회/확인 (로그인 없이)");

// 익명 사용자는 테이블 직접 접근 불가
assert.equal(ok(await anon.from("orders").select("id"), "anon").length, 0);

// 입고
const lines = ok(await sb.from("order_lines").select("id, item_id, quantity").eq("order_id", order.id), "lines");
const duplicate = { line_id: lines[0].id, quantity: 1 };
assert.ok((await sb.rpc("receive_order", { p_order: order.id, p_lines: [duplicate, duplicate] })).error);
assert.ok((await sb.rpc("receive_order", { p_order: order.id, p_lines: [] })).error);
ok(
  await sb.rpc("receive_order", {
    p_order: order.id,
    p_lines: lines.map((l) => ({ line_id: l.id, quantity: l.quantity, expiry_date: "2027-08-31", lot_no: "NEW" })),
  }),
  "receive",
);
stock = ok(await sb.from("item_stock").select("name, on_hand, on_order").eq("clinic_id", clinicId), "stock2");
assert.equal(stock.find((s) => s.name === "필러A").on_hand, 28);
assert.equal(stock.find((s) => s.name === "필러A").on_order, 0);
assert.equal(stock.find((s) => s.name === "리쥬란 힐러").on_hand, 12);
assert.equal(ok(await anon.rpc("get_order_by_token", { p_token: order.confirm_token }), "closed"), null);
const again = await sb.rpc("receive_order", { p_order: order.id, p_lines: [] });
assert.ok(again.error, "이미 입고된 발주는 다시 입고 불가");
console.log("✓ 입고 → 유효기간 로트로 재고 증가, 발주 완료");

// 0 입력 시 로트 정리
const fl = ok(await sb.from("stock_lots").select("id").eq("item_id", filler.id).eq("expiry_date", "2026-12-10"), "fl");
ok(await sb.rpc("save_stock_count", { p_clinic: clinicId, p_lines: [{ item_id: filler.id, lot_id: fl[0].id, quantity: 0 }] }), "zero");
assert.equal(ok(await sb.from("stock_lots").select("id").eq("id", fl[0].id), "gone").length, 0);
console.log("✓ 수량 0 입력 시 로트 삭제");

// 만료 재고는 사용 가능 재고에서 제외 → 발주안 생성
{
  const { sb: s2, clinicId: c2 } = await newClinic("만료테스트의원");
  const sp = ok(await s2.from("suppliers").insert({ clinic_id: c2, company: "XX메디", phone: "01099998888" }).select().single(), "sp");
  const it = ok(
    await s2.from("items").insert({ clinic_id: c2, name: "필러B", unit: "시린지", safety_stock: 10, reorder_qty: 10, supplier_id: sp.id }).select().single(),
    "it",
  );
  const n = ok(
    await s2.rpc("save_stock_count", {
      p_clinic: c2,
      p_lines: [
        { item_id: it.id, lot_id: null, expiry_date: "2020-01-01", quantity: 5 }, // 만료
        { item_id: it.id, lot_id: null, expiry_date: "2099-01-01", quantity: 7 }, // 사용 가능
      ],
    }),
    "cnt",
  );
  const st = ok(await s2.from("item_stock").select("on_hand, usable, expired").eq("id", it.id).single(), "st");
  assert.deepEqual(st, { on_hand: 12, usable: 7, expired: 5 });
  assert.equal(n, 1, "총 12개지만 사용 가능 7개 < 안전재고 10 → 발주안 생성");
  console.log("✓ 만료 재고 제외: 총 12 / 사용 가능 7 / 만료 5 → 발주안 생성");
}

console.log("\n모든 검증 통과");
