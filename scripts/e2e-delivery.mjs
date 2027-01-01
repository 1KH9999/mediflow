// 채널별 발송(알림톡·이메일)을 로컬 Supabase와 가짜 fetch로 검증한다. 외부로는 아무것도 보내지 않는다.
// 실행: node scripts/e2e-delivery.mjs   (먼저 npx supabase start, Node 22.15 이상 + TS 타입 제거 지원 필요)
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const LOCAL = "http://127.0.0.1:54321";
if ((process.env.NEXT_PUBLIC_SUPABASE_URL ?? LOCAL) !== LOCAL) {
  console.error(`로컬 Supabase(${LOCAL})에서만 실행할 수 있습니다.`);
  process.exit(1);
}
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

// 로컬이 아닌 모든 요청은 가짜 발송사로 보내고, 가짜가 없으면 실패시킨다.
const realFetch = globalThis.fetch;
let provider = null;
let calls = [];
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (url.startsWith(`${LOCAL}/`)) return realFetch(input, init);
  if (!provider) throw new Error(`외부 요청 차단: ${url}`);
  calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  return provider(url);
};
const reply = (status, body) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

// 앱의 TypeScript 모듈을 그대로 불러온다.
const src = new URL("../src/", import.meta.url);
registerHooks({
  resolve(spec, ctx, next) {
    const base = spec.startsWith("@/") ? new URL(spec.slice(2), src) : spec.startsWith(".") && ctx.parentURL ? new URL(spec, ctx.parentURL) : null;
    if (base && !existsSync(fileURLToPath(base)) && existsSync(fileURLToPath(`${base}.ts`))) return next(`${base}.ts`, ctx);
    return next(base && spec.startsWith("@/") ? base.href : spec, ctx);
  },
});
for (const k of [
  "SOLAPI_API_KEY", "SOLAPI_API_SECRET", "SOLAPI_SENDER", "SOLAPI_PFID", "SOLAPI_TEMPLATE_ORDER",
  "RESEND_API_KEY", "EMAIL_FROM", "DELIVERY_MOCK_ALIMTALK", "DELIVERY_MOCK_EMAIL", "NODE_ENV",
]) delete process.env[k];
const ch = await import(new URL("lib/delivery/channels.ts", src));
const mail = await import(new URL("lib/delivery/email.ts", src));
const notify = await import(new URL("lib/notify.ts", src));
const { buildOrderMessage } = await import(new URL("lib/delivery/order-message.ts", src));

const mk = () => createClient(LOCAL, KEY, { auth: { persistSession: false } });
const ok = (r, label) => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};
const fails = (r, pattern, label) => {
  assert.ok(r.error, `${label}: 거부되어야 함`);
  assert.match(r.error.message, pattern, label);
};
const sql = (q) =>
  execFileSync("docker", ["exec", "supabase_db_mediflow", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-Atc", q], { encoding: "utf8" }).trim();
// 시간이 흐른 것처럼 그 발주의 기록 전체를 함께 과거로 옮긴다(하나만 옮기면 시도 순서가 뒤바뀐다).
const age = (o, interval) => sql(`update public.notifications set created_at = created_at - interval '${interval}' where order_id = '${o.id}'`);

async function newClinic(name) {
  const sb = mk();
  const email = `e2e-delivery-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@mediflow.test`;
  ok(await sb.auth.signUp({ email, password: "e2e-test-pass-1" }), "signUp");
  const id = ok(await sb.rpc("create_clinic", { p_name: name, p_business_no: "", p_phone: "0212345678", p_display_name: "실장" }), "clinic");
  return { sb, id };
}

const PHONE = "01000000000";
const EMAIL = "supplier@mediflow.test";
async function newOrder(c, contacts, approve = true) {
  const tag = Math.random().toString(36).slice(2, 8);
  const sup = ok(
    await c.sb.from("suppliers").insert({ clinic_id: c.id, company: `가상메디칼${tag}`, rep_name: "비공개담당", memo: "비공개메모", ...contacts }).select().single(),
    "supplier",
  );
  const item = ok(
    await c.sb.from("items").insert({ clinic_id: c.id, name: `가상필러${tag}`, spec: "1cc", unit: "개", safety_stock: 5, reorder_qty: 7, supplier_id: sup.id }).select().single(),
    "item",
  );
  ok(await c.sb.rpc("generate_order_drafts", { p_clinic: c.id }), "drafts");
  const order = ok(await c.sb.from("orders").select("id, confirm_token, order_lines(id, quantity)").eq("supplier_id", sup.id).single(), "order");
  if (approve) {
    ok(await c.sb.rpc("save_order_draft", { p_order: order.id, p_lines: order.order_lines, p_note: "금요일까지", p_approve: true }), "approve");
  }
  return { ...order, sup, item };
}
const claim = (c, o, channel, previous = null, more = {}) =>
  c.sb.rpc("claim_order_delivery", {
    p_order: o.id, p_channel: channel, p_previous: previous,
    p_recipient: channel === "email" ? EMAIL : PHONE, p_body: "테스트", ...more,
  });
const finish = (c, attempt, r) =>
  c.sb.rpc("finish_order_delivery", { p_attempt: attempt, p_status: r.status, p_error: r.error ?? null, p_provider_ref: r.ref ?? null });
const attempts = async (c, o) =>
  ok(await c.sb.from("notifications").select("id, channel, to_phone, to_email, status, error, provider_ref, created_at").eq("order_id", o.id), "attempts");
const orderStatus = async (c, o) => ok(await c.sb.from("orders").select("status").eq("id", o.id).single(), "status").status;
const states = async (c, o) => {
  const all = await attempts(c, o);
  return Object.fromEntries(ch.CHANNELS.map((x) => [x, ch.deliveryState(ch.latestAttempt(all, x), Date.now())]));
};

const sample = buildOrderMessage({
  site: "http://localhost:3000", token: "00000000-0000-4000-8000-000000000000",
  clinic: { name: '<b>A&B</b>"\r\nBcc: x@evil.test', phone: "0212345678" }, note: "<script>1</script>",
  lines: [{ quantity: 2, items: { name: "필러'A", spec: null, unit: "개" } }],
});
const email = { to: EMAIL, ...mail.orderRequestEmail({ ...sample, text: sample.body }) };
const alimtalk = { to: PHONE, templateId: "T", variables: sample.variables, attemptId: "att-1" };

// ── 발송사 코드 (가짜 fetch) ──
{
  assert.equal(mail.isEmailConfigured(), false);
  assert.equal((await mail.sendEmail(email, "att-1")).status, "skipped");
  assert.equal((await notify.sendAlimtalk(alimtalk)).status, "skipped");
  process.env.RESEND_API_KEY = "test-key";
  assert.equal((await mail.sendEmail(email, "att-1")).status, "skipped", "발신 주소가 없으면 미발송");
  process.env.EMAIL_FROM = "bad\r\nBcc: x@evil.test";
  assert.equal((await mail.sendEmail(email, "att-1")).status, "skipped", "잘못된 발신 주소는 미발송");
  assert.equal(calls.length, 0);
  console.log("✓ 설정 누락 → 외부 요청 없이 미발송");

  process.env.EMAIL_FROM = "order@mediflow.test";
  provider = reply(200, { id: "re_1" });
  assert.deepEqual(await mail.sendEmail(email, "att-1"), { status: "sent", ref: "re_1" });
  const [c] = calls;
  assert.equal(c.url, "https://api.resend.com/emails");
  assert.equal(c.headers["Idempotency-Key"], "order-request/att-1");
  assert.equal(c.headers.Authorization, "Bearer test-key");
  assert.deepEqual(c.body.to, [EMAIL]);
  assert.equal(c.body.from, "오더루프 <order@mediflow.test>");
  assert.doesNotMatch(c.body.subject, /[\r\n]/);
  assert.doesNotMatch(c.body.html, /<script>|<b>A/);
  assert.match(c.body.html, /&lt;script&gt;/);
  assert.match(c.body.text, /필러'A 2개/);
  for (const to of ["a@b.test\r\nBcc: c@d.test", "a@b.test,c@d.test", "X <a@b.test>", "a@b"]) {
    assert.equal((await mail.sendEmail({ ...email, to }, "x")).status, "failed", to);
  }
  assert.equal(calls.length, 1, "잘못된 주소로는 요청하지 않음");

  const cases = [
    [reply(422, { name: "validation_error" }), "failed"], [reply(401, {}), "failed"], [reply(429, {}), "failed"],
    [reply(409, {}), "pending"], [reply(408, {}), "pending"], [reply(500, "x"), "pending"], [reply(200, {}), "pending"], [reply(200, "<html>"), "pending"],
    [() => { throw new DOMException("timeout", "TimeoutError"); }, "pending"],
  ];
  for (const [p, want] of cases) {
    provider = p;
    assert.equal((await mail.sendEmail(email, "x")).status, want);
  }
  console.log("✓ 이메일: 멱등 키, 이스케이프, 헤더 삽입 차단, 거절=실패, 불명확=확인 필요");

  for (const k of ["API_KEY", "API_SECRET", "SENDER", "PFID", "TEMPLATE_ORDER"]) process.env[`SOLAPI_${k}`] = "test";
  for (const [p, want] of [
    [reply(200, { groupInfo: { groupId: "G1" } }), { status: "sent", ref: "G1" }],
    [reply(200, { failedMessageList: [{ statusMessage: "거절" }] }), { status: "failed", error: "거절" }],
  ]) {
    provider = p;
    assert.deepEqual(await notify.sendAlimtalk(alimtalk), want);
  }
  for (const p of [reply(200, {}), reply(503, {}), () => { throw new TypeError("network"); }]) {
    provider = p;
    assert.equal((await notify.sendAlimtalk(alimtalk)).status, "pending");
  }
  const template = readFileSync(new URL("../orderloop-alimtalk.txt", import.meta.url), "utf8").replaceAll("\r\n", "\n").trim();
  const filled = template.replace(/#\{[^}]+\}/g, (v) => {
    assert.ok(v in sample.variables, `템플릿 변수 없음: ${v}`);
    return sample.variables[v];
  });
  assert.equal(filled, sample.body, "알림톡 템플릿과 메시지 본문이 같아야 함");
  console.log("✓ 알림톡: 접수/실패/불명확 구분, 심사 템플릿과 본문 일치");

  // 모의 발송: 개발에서만, 외부 요청 없이
  calls = [];
  provider = null;
  for (const [mode, want] of [["success", "sent"], ["failure", "failed"], ["timeout", "pending"]]) {
    process.env.DELIVERY_MOCK_EMAIL = process.env.DELIVERY_MOCK_ALIMTALK = mode;
    for (const r of [await mail.sendEmail(email, "m"), await notify.sendAlimtalk(alimtalk)]) {
      assert.equal(r.status, want);
      assert.ok(ch.isMockRef(r.ref));
    }
  }
  process.env.DELIVERY_MOCK_EMAIL = "success";
  process.env.NODE_ENV = "production";
  provider = reply(200, { id: "re_prod" });
  assert.equal((await mail.sendEmail(email, "m")).ref, "re_prod", "운영에서는 모의 설정을 무시");
  process.env.NODE_ENV = "test";
  provider = null;
  console.log("✓ 모의 발송 3종, 운영 환경에서는 무시");
}

// ── 거래처 연락처 규칙 ──
assert.ok(ch.contactError("manual", { phone: null, email: null }));
assert.ok(ch.contactError("both", { phone: PHONE, email: null }));
assert.ok(ch.contactError("alimtalk", { phone: null, email: EMAIL }));
assert.equal(ch.contactError("email", { phone: null, email: EMAIL }), null);
assert.deepEqual(ch.defaultChannels("both", { phone: null, email: EMAIL }), ["email"]);
assert.deepEqual(ch.defaultChannels("manual", { phone: PHONE, email: EMAIL }), []);
assert.equal(ch.latestAttempt([{ id: "old", channel: null, status: "sent", created_at: "2026-01-01" }], "alimtalk").id, "old");

const a = await newClinic("발송테스트의원");
const b = await newClinic("다른의원");
const both = { phone: PHONE, email: EMAIL, preferred_channel: "both" };

// ── 두 채널: 동시 클릭, 한쪽 실패, 실패한 쪽만 재시도 ──
{
  const draft = await newOrder(a, both, false);
  fails(await claim(a, draft, "email"), /처리된 발주/, "승인 전 발송");

  const o = await newOrder(a, both);
  const race = await Promise.all(["alimtalk", "email", "alimtalk", "email"].map((c) => claim(a, o, c)));
  for (const i of [0, 1]) assert.equal([race[i], race[i + 2]].filter((r) => !r.error).length, 1, "채널마다 하나만 선점");
  const kakao = (race[0].data ?? race[2].data), mailTry = (race[1].data ?? race[3].data);
  assert.deepEqual(await states(a, o), { alimtalk: "requested", email: "requested" });
  fails(await a.sb.rpc("cancel_order", { p_order: o.id }), /발송 처리 중/, "발송 중 취소");

  process.env.DELIVERY_MOCK_ALIMTALK = "success";
  process.env.DELIVERY_MOCK_EMAIL = "failure";
  ok(await finish(a, kakao, await notify.sendAlimtalk({ ...alimtalk, attemptId: kakao })), "finish kakao");
  ok(await finish(a, mailTry, await mail.sendEmail(email, mailTry)), "finish mail");
  assert.deepEqual(await states(a, o), { alimtalk: "accepted", email: "failed" });
  assert.equal(await orderStatus(a, o), "sent", "발송 실패가 승인을 되돌리지 않음");
  fails(await finish(a, mailTry, { status: "sent" }), /저장하지 못했습니다/, "끝난 시도 덮어쓰기");
  fails(await claim(a, o, "email", mailTry), /잠시 후/, "30초 이내 재시도");

  age(o, "31 seconds");
  fails(await claim(a, o, "email", null), /잠시 후/, "오래된 화면(기록 없음)");
  fails(await claim(a, o, "email", kakao), /잠시 후/, "다른 채널의 기록으로 재시도");
  fails(await claim(a, o, "alimtalk", kakao), /이미 접수된/, "접수된 채널 재발송");
  const retry = await Promise.all([claim(a, o, "email", mailTry), claim(a, o, "email", mailTry)]);
  assert.equal(retry.filter((r) => !r.error).length, 1, "재시도 두 번 클릭");
  const second = retry.find((r) => !r.error).data;
  process.env.DELIVERY_MOCK_EMAIL = "timeout";
  ok(await finish(a, second, await mail.sendEmail(email, second)), "finish timeout");
  assert.deepEqual(await states(a, o), { alimtalk: "accepted", email: "unknown" });
  age(o, "31 seconds");
  fails(await claim(a, o, "email", second), /잠시 후/, "결과 불명은 5분 대기");
  age(o, "5 minutes");
  fails(await claim(a, o, "email", mailTry), /잠시 후/, "오래된 화면");
  const third = ok(await claim(a, o, "email", second), "5분 뒤 재시도");
  ok(await finish(a, third, { status: "sent", ref: "re_3" }), "finish 3");
  const rows = await attempts(a, o);
  assert.equal(rows.filter((r) => r.channel === "alimtalk").length, 1, "성공한 채널은 한 번만");
  assert.ok(rows.every((r) => (r.channel === "email" ? r.to_email === EMAIL && !r.to_phone : r.to_phone === PHONE && !r.to_email)));
  const again = ok(await claim(a, o, "alimtalk", kakao, { p_resend: true }), "명시적 재발송");
  ok(await finish(a, again, { status: "sent" }), "finish again");
  console.log("✓ 채널별 선점·실패·재시도 독립, 동시 클릭·오래된 화면·접수된 채널 재발송 차단");
}

// ── 이메일 전용, 설정 누락, 연락처 변경, 기존 함수 ──
{
  const o = await newOrder(a, { phone: null, email: EMAIL, preferred_channel: "email" });
  fails(await claim(a, o, "alimtalk"), /연락처/, "전화 없는 거래처에 알림톡");
  fails(await claim(a, o, "sms"), /발송 방식/, "없는 채널");
  fails(await claim(a, o, "email", null, { p_recipient: "other@mediflow.test" }), /연락처/, "다른 주소");
  const t = ok(await claim(a, o, "email"), "email only");
  delete process.env.DELIVERY_MOCK_EMAIL;
  delete process.env.RESEND_API_KEY;
  ok(await finish(a, t, await mail.sendEmail(email, t)), "skipped");
  assert.deepEqual(await states(a, o), { alimtalk: "none", email: "skipped" });
  fails(await a.sb.from("suppliers").insert({ clinic_id: a.id, company: "연락처없음" }), /suppliers_contact_required/, "연락처 없는 거래처");

  const legacy = await newOrder(a, both);
  const mailId = ok(await claim(a, legacy, "email"), "mail first");
  const old = ok(await a.sb.rpc("claim_order_message", { p_order: legacy.id, p_previous: null, p_phone: PHONE, p_body: "x" }), "legacy claim");
  ok(await a.sb.rpc("finish_order_message", { p_attempt: old, p_status: "sent", p_error: null }), "legacy finish");
  assert.deepEqual(await states(a, legacy), { alimtalk: "accepted", email: "requested" });
  age(legacy, "31 seconds");
  fails(await a.sb.rpc("claim_order_message", { p_order: legacy.id, p_previous: mailId, p_phone: PHONE, p_body: "x" }), /잠시 후/, "legacy stale");
  ok(await a.sb.rpc("claim_order_message", { p_order: legacy.id, p_previous: old, p_phone: PHONE, p_body: "x" }), "legacy resend");
  console.log("✓ 이메일 전용 거래처, 설정 누락, 연락처 불일치, 재배포 전 앱의 기존 함수");
}

// ── 공개 링크, 확인, 만료, 취소 ──
{
  const anon = mk();
  const view = (t) => anon.rpc("get_order_by_token", { p_token: t });
  const confirm = (t) => anon.rpc("confirm_order_by_token", { p_token: t });
  const o = await newOrder(a, both);
  const pub = ok(await view(o.confirm_token), "view");
  ok(await view(o.confirm_token), "view again");
  assert.equal(await orderStatus(a, o), "sent", "열람만으로 확인되지 않음");
  assert.deepEqual(Object.keys(pub).sort(), ["clinic_name", "clinic_phone", "confirmed_at", "lines", "note", "rep_name", "sent_at", "status", "supplier_company"]);
  assert.deepEqual(Object.keys(pub.lines[0]).sort(), ["manufacturer", "name", "quantity", "spec", "unit"]);
  assert.equal(pub.lines.length, 1);
  const raw = JSON.stringify(pub);
  for (const secret of ["비공개메모", PHONE, EMAIL, o.id, o.sup.id, o.item.id, a.id]) assert.ok(!raw.includes(secret), `노출: ${secret}`);
  const twice = await Promise.all([confirm(o.confirm_token), confirm(o.confirm_token)]);
  assert.deepEqual(twice.map((r) => ok(r, "confirm")).sort(), [false, true], "동시 확인은 한 번만");
  assert.equal(await orderStatus(a, o), "confirmed");
  fails(await claim(a, o, "email"), /처리된 발주/, "확인된 발주 발송");

  const ex = await newOrder(a, both);
  sql(`update public.orders set sent_at = now() - interval '169 hours' where id = '${ex.id}'`);
  assert.equal(ok(await view(ex.confirm_token), "expired"), null);
  assert.equal(ok(await confirm(ex.confirm_token), "expired confirm"), false);
  fails(await claim(a, ex, "email"), /만료/, "만료된 발주 발송");

  const ca = await newOrder(a, both);
  ok(await a.sb.rpc("cancel_order", { p_order: ca.id }), "cancel");
  assert.equal(ok(await view(ca.confirm_token), "cancelled"), null);
  assert.equal(ok(await confirm(ca.confirm_token), "cancelled confirm"), false);
  fails(await claim(a, ca, "alimtalk"), /처리된 발주/, "취소된 발주 발송");
  assert.equal(ok(await view("00000000-0000-4000-8000-000000000000"), "unknown"), null);
  console.log("✓ 공개 링크: 열람≠확인, 중복 확인·만료·취소 처리, 내부 정보 미노출");

  // 다른 병원과 비로그인 접근
  const t = await newOrder(a, both);
  const mine = ok(await claim(a, t, "email"), "mine");
  fails(await claim(b, t, "alimtalk"), /권한/, "다른 병원 선점");
  fails(await finish(b, mine, { status: "sent" }), /저장하지 못했습니다/, "다른 병원 결과 저장");
  assert.equal((await attempts(b, t)).length, 0);
  fails(await claim({ sb: anon }, t, "alimtalk"), /permission denied/, "비로그인 선점");
  fails(await finish({ sb: anon }, mine, { status: "sent" }), /permission denied/, "비로그인 결과 저장");
  for (const table of ["orders", "order_lines", "suppliers", "notifications", "clinics"]) {
    const r = await anon.from(table).select("*");
    assert.ok(r.error || r.data.length === 0, `비로그인 ${table} 조회`);
  }
  fails(
    await a.sb.from("notifications").insert({ clinic_id: a.id, order_id: t.id, kind: "order_request", channel: "email", to_email: EMAIL, body: "x", status: "sent" }),
    /permission denied/, "발송 기록 직접 작성",
  );
  fails(await a.sb.from("notifications").update({ status: "sent" }).eq("id", mine), /permission denied/, "발송 기록 직접 수정");
  console.log("✓ 병원 간 격리, 비로그인 제한, 기록 직접 수정 차단");
}

console.log("\n발송 검증 모두 통과 (실제 외부 발송 없음)");
process.exit(0);
