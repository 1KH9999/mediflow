// 로컬 Supabase에서 직접 발주와 기준 일괄 입력을 검증한다. 운영 DB에서는 실행하지 않는다.
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
if (!["127.0.0.1", "localhost"].includes(new globalThis.URL(URL).hostname)) throw new Error("로컬 DB에서만 실행하세요.");

const mk = () => createClient(URL, KEY, { auth: { persistSession: false } });
const ok = (r, label) => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};
const fails = (r, text) => assert.match(r.error?.message ?? "(성공함)", text);

async function newClinic(name) {
  const sb = mk();
  ok(await sb.auth.signUp({ email: `e2e-${crypto.randomUUID()}@mediflow.test`, password: crypto.randomUUID() }), "signUp");
  const clinic = ok(await sb.rpc("create_clinic", { p_name: name, p_business_no: "", p_phone: "0212345678", p_display_name: "실장" }), "clinic");
  return { sb, clinic };
}

const { sb, clinic } = await newClinic("직접발주의원");
const other = await newClinic("다른의원");
const [a, b] = ok(await sb.from("suppliers").insert([
  { clinic_id: clinic, company: "가메디", phone: "01011112222" },
  { clinic_id: clinic, company: "나메디", phone: "01033334444" },
]).select(), "suppliers");
const items = ok(await sb.from("items").insert([
  { clinic_id: clinic, name: "톡신", supplier_id: a.id },
  { clinic_id: clinic, name: "필러", supplier_id: a.id },
  { clinic_id: clinic, name: "주사침", supplier_id: b.id },
  { clinic_id: clinic, name: "거래처없음" },
]).select(), "items");
const id = Object.fromEntries(items.map((i) => [i.name, i.id]));
const draft = (lines, client = sb) => client.rpc("create_order_drafts", {
  p_clinic: clinic, p_lines: lines.map(([name, quantity]) => ({ item_id: id[name], quantity })),
});
const orders = async () => ok(await sb.from("orders").select("id, status, supplier_id, order_lines(id, item_id, quantity)").eq("clinic_id", clinic), "orders");

// 안전재고가 0이고 재고가 넉넉해도 고른 품목은 발주할 수 있다.
const made = ok(await draft([["톡신", 3], ["주사침", 7]]), "draft");
assert.equal(made.length, 2);
let list = await orders();
assert.deepEqual(list.map((o) => o.status), ["draft", "draft"]);
console.log("✓ 고른 품목이 거래처별 승인 대기 발주안으로 나뉨");

await Promise.all([draft([["톡신", 5], ["필러", 2]]), draft([["톡신", 5], ["필러", 2]])]).then((rs) => rs.forEach((r) => ok(r, "again")));
list = await orders();
assert.equal(list.length, 2);
const first = list.find((o) => o.supplier_id === a.id);
assert.deepEqual(Object.fromEntries(first.order_lines.map((l) => [l.item_id, l.quantity])), { [id["톡신"]]: 5, [id["필러"]]: 2 });
console.log("✓ 동시에 두 번 눌러도 발주안과 수량이 늘지 않음");

fails(await draft([["거래처없음", 1], ["필러", 9]]), /거래처를 먼저 지정/);
fails(await draft([["필러", 0]]), /1 이상/);
fails(await draft([["필러", 1], ["필러", 2]]), /두 번/);
fails(await draft([]), /선택/);
fails(await draft([["필러", 9]], other.sb), /권한/);
assert.ok((await draft([["필러", 9]], mk())).error);
fails(await other.sb.rpc("create_order_drafts", { p_clinic: other.clinic, p_lines: [{ item_id: id["필러"], quantity: 1 }] }), /찾을 수 없습니다/);
assert.equal((await orders()).find((o) => o.supplier_id === a.id).order_lines.find((l) => l.item_id === id["필러"]).quantity, 2);
console.log("✓ 잘못된 요청과 다른 병원 요청은 거부하고 일부만 저장하지 않음");

ok(await sb.rpc("save_order_draft", { p_order: first.id, p_lines: first.order_lines, p_note: "", p_approve: true }), "approve");
const next = ok(await draft([["필러", 4]]), "next");
assert.notEqual(next[0], first.id);
list = await orders();
assert.equal(list.find((o) => o.id === first.id).order_lines.find((l) => l.item_id === id["필러"]).quantity, 2);
console.log("✓ 승인한 발주는 그대로 두고 새 발주안을 만듦");

// 기준 일괄 입력
const fill = (lines, client = sb) => client.rpc("fill_item_standards", { p_clinic: clinic, p_lines: lines });
const before = (await orders()).length;
assert.equal(ok(await fill([
  { item_id: id["거래처없음"], safety_stock: 5, reorder_qty: 10, supplier_id: b.id },
  { item_id: id["주사침"], safety_stock: 4 },
]), "fill"), 2);
const after = ok(await sb.from("items").select("name, safety_stock, reorder_qty, supplier_id").eq("clinic_id", clinic), "after");
assert.deepEqual(after.find((i) => i.name === "거래처없음"), { name: "거래처없음", safety_stock: 5, reorder_qty: 10, supplier_id: b.id });
assert.deepEqual(after.find((i) => i.name === "주사침"), { name: "주사침", safety_stock: 4, reorder_qty: 1, supplier_id: b.id });
assert.equal((await orders()).length, before);
console.log("✓ 기준을 한꺼번에 저장하고 비운 값은 유지, 발주안은 만들지 않음");

fails(await fill([{ item_id: id["톡신"], safety_stock: 9 }, { item_id: id["필러"], reorder_qty: 0 }]), /1 이상/);
fails(await fill([{ item_id: id["톡신"], safety_stock: 9 }, { item_id: crypto.randomUUID(), safety_stock: 1 }]), /찾을 수 없습니다/);
fails(await fill([{ item_id: id["톡신"], supplier_id: crypto.randomUUID() }]), /거래처를 찾을 수 없습니다/);
fails(await fill([{ item_id: id["톡신"], safety_stock: 9 }], other.sb), /권한/);
assert.equal(ok(await sb.from("items").select("safety_stock").eq("id", id["톡신"]).single(), "toxin").safety_stock, 0);
console.log("✓ 한 줄이라도 잘못되면 전체를 저장하지 않음, 다른 병원은 거부");

console.log("\n직접 발주와 기준 일괄 입력 검증 통과");
