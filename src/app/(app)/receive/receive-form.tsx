"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { fmtDate } from "@/lib/format";
import type { RecognizedDocument, ScannedCode } from "@/lib/receipt-types";
import { lookupBarcode, saveReceipt, type DuplicateDocument, type OverReceipt, type ReceiptInput } from "./actions";
import { BarcodeScanner } from "./barcode-scanner";
import { ItemSelect, LineCard } from "./line-card";
import {
  applyScan, companyKey, dropFilledSeeds, fromRecognized, isSkipped, newLine, seedFromOrder,
  type Line, type OpenOrder, type ReceiveItem,
} from "./lines";
import { PhotoCapture } from "./photo-capture";

type Supplier = { id: string; company: string };
type Props = { items: ReceiveItem[]; orders: OpenOrder[]; suppliers: Supplier[]; initialOrderId: string; today: string };

type Draft = {
  orderId: string;
  supplierId: string;
  documentNo: string;
  documentDate: string;
  note: string;
  lines: Line[];
  closeRemainder: boolean;
  /** 사진 인식 뒤 담당자에게 알릴 내용 */
  notices: string[];
  /** 스캔 결과 안내 (화면 낭독기에도 전달) */
  scanned: string;
};

type Unlinked = { code: string; scans: ScannedCode[]; previous: string | null };
type Review =
  | { kind: "local"; input: ReceiptInput; warnings: string[] }
  | { kind: "server"; input: ReceiptInput; over: OverReceipt[]; duplicates: DuplicateDocument[] };
type Saved = { orderId: string | null; orderStatus: string | null; count: number; barcodeErrors: string[] };

// http로 연 화면에서는 crypto.randomUUID가 없을 수 있다.
function newRequestId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 저장하거나 취소하면 편집 내용을 통째로 버리고 새로 시작한다. */
export function ReceiveForm(props: Props) {
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState<Saved | null>(null);

  if (saved) {
    return (
      <section className="card space-y-4 text-center" role="status">
        <p className="text-lg font-semibold">입고 {saved.count}줄을 재고에 반영했습니다.</p>
        {saved.orderId && (
          <p className="text-sm text-brand-600">
            {saved.orderStatus === "received" ? "발주가 입고 완료되었습니다." : "아직 안 들어온 수량이 있어 발주는 계속 진행 중입니다."}
          </p>
        )}
        {saved.barcodeErrors.length > 0 && (
          <div className="rounded-lg bg-low-50 p-3 text-left text-sm text-low-800">
            입고는 저장했지만 바코드 연결은 저장하지 못했습니다.
            <ul className="list-disc pl-5">{saved.barcodeErrors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn" onClick={() => { setSaved(null); setRound(round + 1); }}>다른 입고 등록</button>
          {saved.orderId && <Link className="btn-outline" href={`/orders/${saved.orderId}`}>발주 보기</Link>}
          <Link className="btn-outline" href="/">재고 보기</Link>
        </div>
      </section>
    );
  }
  return (
    <Editor
      key={round}
      {...props}
      initialOrderId={round === 0 ? props.initialOrderId : ""}
      onSaved={setSaved}
      onDiscard={() => setRound(round + 1)}
    />
  );
}

function Editor({ items, orders, suppliers, initialOrderId, today, onSaved, onDiscard }: Props & { onSaved: (s: Saved) => void; onDiscard: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => {
    const order = orders.find((o) => o.id === initialOrderId);
    return {
      orderId: order?.id ?? "", supplierId: order?.supplier_id ?? "", documentNo: "", documentDate: "", note: "",
      // 첫 줄의 키는 서버와 브라우저에서 같아야 한다.
      lines: seedFromOrder([], order).map((l, i) => ({ ...l, key: `s${i + 1}` })), closeRemainder: false, notices: [], scanned: "",
    };
  });
  const [unlinked, setUnlinked] = useState<Unlinked[]>([]);
  const [lookups, setLookups] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const requestId = useRef<string | null>(null);
  const codes = useRef(new Map<string, string>()); // 이 화면에서 확인한 코드 → 품목
  const links = useRef(new Map<string, { item_id: string; relink: boolean }>()); // 확정할 때 저장할 새 연결

  const order = orders.find((o) => o.id === draft.orderId);
  const active = draft.lines.filter((l) => !isSkipped(l));
  const incoming = (itemId: string) => active.reduce((s, l) => s + (l.item_id === itemId ? Number(l.quantity) || 0 : 0), 0);
  const hasSample = active.some((l) => l.recognized?.sample);
  // 직접 입고인데 같은 품목이 발주 대기 중이면 발주에 연결하도록 알린다.
  const waiting = order ? [] : orders.filter((o) => o.lines.some((l) => l.quantity > l.received && active.some((a) => a.item_id === l.item_id)));

  // 내용을 고치면 이전 확인은 무효다.
  const edit = (change: (d: Draft) => Draft) => {
    setReview(null);
    setError("");
    setDraft(change);
  };
  const editLine = (key: string, patch: Partial<Line>, field?: string) =>
    edit((d) => ({
      ...d,
      lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch, uncertain: field ? l.uncertain.filter((u) => u !== field) : l.uncertain } : l)),
    }));
  const pickItem = (key: string, itemId: string) =>
    edit((d) => ({
      ...d,
      lines: dropFilledSeeds(d.lines.map((l) => (l.key === key
        ? { ...l, item_id: itemId, relink: false, uncertain: l.uncertain.filter((u) => u !== "name" && u !== "spec") }
        : l))),
    }));
  const pickOrder = (orderId: string) =>
    edit((d) => {
      const next = orders.find((o) => o.id === orderId);
      return { ...d, orderId, supplierId: next?.supplier_id ?? d.supplierId, closeRemainder: false, lines: seedFromOrder(d.lines, next) };
    });

  const addScans = (scans: ScannedCode[], itemId: string) =>
    edit((d) => {
      let lines = d.lines;
      let scanned = d.scanned;
      for (const scan of scans) {
        const r = applyScan(lines, scan, itemId);
        lines = dropFilledSeeds(r.lines);
        const item = items.find((i) => i.id === r.line.item_id);
        scanned = `${item?.name ?? "품목"}${r.line.lot_no ? ` · LOT ${r.line.lot_no}` : ""} · 수량 ${r.line.quantity}${item?.unit ?? ""}`;
      }
      return { ...d, lines, scanned };
    });

  async function onScan(scan: ScannedCode) {
    if (busy.current) return;
    const known = codes.current.get(scan.code);
    if (known) return addScans([scan], known);
    setLookups((n) => n + 1);
    try {
      const r = await lookupBarcode(scan.code);
      const linked = codes.current.get(scan.code); // 조회하는 사이 담당자가 연결했을 수 있다
      if (linked) return addScans([scan], linked);
      if ("error" in r) return setError(r.error);
      if (r.item && items.some((i) => i.id === r.item?.id)) {
        codes.current.set(scan.code, r.item.id);
        return addScans([scan], r.item.id);
      }
      const previous = r.item?.name ?? null;
      setReview(null);
      setUnlinked((u) => u.some((x) => x.code === scan.code)
        ? u.map((x) => (x.code === scan.code ? { ...x, scans: [...x.scans, scan] } : x))
        : [...u, { code: scan.code, scans: [scan], previous }]);
    } catch {
      setError("바코드를 조회하지 못했습니다. 연결 상태를 확인하고 다시 스캔해 주세요.");
    } finally {
      setLookups((n) => n - 1);
    }
  }

  function linkCode(u: Unlinked, itemId: string) {
    codes.current.set(u.code, itemId);
    links.current.set(u.code, { item_id: itemId, relink: u.previous !== null });
    setUnlinked((list) => list.filter((x) => x.code !== u.code));
    addScans(u.scans, itemId);
  }

  function onRecognized({ document: doc, sample }: { document: RecognizedDocument; provider: string; sample: boolean }) {
    if (busy.current) return;
    edit((d) => {
      const notices: string[] = [];
      const keep = (label: string, current: string, read: string | null) => {
        if (!read) {
          if (!current) notices.push(`${label}: 문서에서 읽지 못했습니다.`);
          return current;
        }
        if (current && current !== read) notices.push(`${label}: 문서에는 ${read}(으)로 보이지만 입력한 값을 유지했습니다.`);
        return current || read;
      };
      let supplierId = d.supplierId;
      if (!doc.supplier_name) {
        if (!supplierId) notices.push("거래처: 문서에서 읽지 못했습니다.");
      } else {
        const matches = suppliers.filter((s) => companyKey(s.company) === companyKey(doc.supplier_name ?? ""));
        if (!supplierId && matches.length === 1) supplierId = matches[0].id;
        else if (!supplierId) notices.push(`거래처: 문서의 ${doc.supplier_name}을(를) 거래처 목록에서 골라 주세요.`);
        else if (!matches.some((s) => s.id === supplierId)) notices.push(`거래처: 문서에는 ${doc.supplier_name}(으)로 보입니다. 선택한 거래처가 맞는지 확인하세요.`);
      }
      if (!doc.lines.length) notices.push("품목: 문서에서 읽은 품목이 없습니다. 직접 추가해 주세요.");
      const kept = d.lines.filter((l) => l.item_id || !isSkipped({ ...l, fromOrder: true }));
      const lines = dropFilledSeeds([...kept, ...doc.lines.map((l) => fromRecognized(l, sample, items))]);
      return {
        ...d,
        supplierId,
        documentNo: keep("문서번호", d.documentNo, doc.document_no),
        documentDate: keep("문서 날짜", d.documentDate, doc.document_date),
        lines: lines.length ? lines : [newLine()],
        notices,
      };
    });
  }

  function fail(text: string, line?: Line) {
    setReview(null);
    setError(text);
    if (line) document.getElementById(line.key)?.focus();
  }

  function submit() {
    if (busy.current) return;
    if (unlinked.length) return fail("연결하지 않은 바코드가 있습니다. 품목에 연결하거나 제외해 주세요.");
    if (!active.length) return fail("입고할 품목의 수량을 한 줄 이상 입력하세요.");
    for (const l of active) {
      const n = draft.lines.indexOf(l) + 1;
      if (!l.item_id) return fail(`${n}번째 줄의 품목을 선택하세요.`, l);
      if (!/^\d{1,9}$/.test(l.quantity) || Number(l.quantity) < 1) return fail(`${n}번째 줄의 수량을 1 이상의 정수로 입력하세요.`, l);
      if (l.unit_price && !/^\d{1,12}(\.\d{1,2})?$/.test(l.unit_price)) return fail(`${n}번째 줄의 단가를 확인하세요.`, l);
    }

    const barcodes = new Map(links.current);
    for (const l of active) if (l.relink && l.scan && l.item_id !== l.scan.item_id) barcodes.set(l.scan.code, { item_id: l.item_id, relink: true });
    requestId.current ??= newRequestId();
    const input: ReceiptInput = {
      requestId: requestId.current,
      source: active.some((l) => l.recognized) ? "photo" : active.some((l) => l.scan) ? "barcode" : "manual",
      orderId: draft.orderId || null,
      supplierId: draft.supplierId || null,
      documentNo: draft.documentNo.trim() || null,
      documentDate: draft.documentDate || null,
      note: draft.note.trim() || null,
      lines: active.map((l) => ({
        item_id: l.item_id,
        quantity: Number(l.quantity),
        expiry_date: l.expiry_date || null,
        lot_no: l.lot_no.trim() || null,
        unit_price: l.unit_price ? Number(l.unit_price) : null,
      })),
      closeRemainder: draft.closeRemainder,
      confirmed: false,
      barcodes: Array.from(barcodes, ([code, b]) => ({ code, ...b })),
    };

    const count = (test: (l: Line) => boolean) => active.filter(test).length;
    const noExpiry = count((l) => !l.expiry_date);
    const expired = count((l) => !!l.expiry_date && l.expiry_date < today);
    const unsure = count((l) => l.uncertain.length > 0);
    const units = count((l) => !!l.recognized?.unit && l.recognized.unit.trim() !== items.find((i) => i.id === l.item_id)?.unit.trim());
    const warnings = [
      hasSample && "샘플 인식 결과가 들어 있습니다. 실제 거래명세서를 읽은 값이 아니며, 확정하면 재고에 그대로 반영됩니다.",
      unsure > 0 && `'확인 필요' 표시가 남은 줄이 ${unsure}개 있습니다.`,
      units > 0 && `문서 단위와 재고 단위가 다른 줄이 ${units}개 있습니다. 환산한 수량인지 확인하세요.`,
      noExpiry > 0 && `유효기간이 비어 있는 줄이 ${noExpiry}개 있습니다.`,
      expired > 0 && `유효기간이 지난 줄이 ${expired}개 있습니다.`,
      waiting.length > 0 && "같은 품목의 발주가 아직 진행 중입니다. 발주에 연결하지 않으면 발주 수량이 계속 입고 대기로 남습니다.",
      draft.closeRemainder && "이번에 안 들어온 나머지 발주 수량은 더 받지 않는 것으로 끝냅니다.",
    ].filter((w): w is string => !!w);
    if (warnings.length) return setReview({ kind: "local", input, warnings });
    send(input);
  }

  function send(input: ReceiptInput) {
    if (busy.current) return;
    busy.current = true;
    setError("");
    start(async () => {
      try {
        const r = await saveReceipt(input);
        if (r.status === "saved") {
          onSaved({ orderId: input.orderId, orderStatus: r.orderStatus, count: input.lines.length, barcodeErrors: r.barcodeErrors });
        } else if (r.status === "confirm") {
          setReview({ kind: "server", input, over: r.over, duplicates: r.duplicates });
        } else {
          setReview(null);
          setError(r.error);
        }
      } catch {
        // 같은 요청 번호를 유지하므로 다시 눌러도 두 번 반영되지 않는다.
        setReview(null);
        setError("저장 결과를 확인하지 못했습니다. 내용을 바꾸지 말고 입고 확정을 다시 눌러 주세요. 이미 저장됐다면 한 번만 반영됩니다.");
      } finally {
        busy.current = false;
      }
    });
  }

  const dirty = active.some((l) => l.quantity || l.item_id || l.recognized) || unlinked.length > 0 || !!draft.documentNo || !!draft.note;

  return (
    <fieldset disabled={pending} className="min-w-0 space-y-4 pb-28">
      <legend className="sr-only">입고 등록</legend>

      <section className="card space-y-4 px-4 sm:px-6" aria-labelledby="receive-target">
        <h2 id="receive-target" className="card-title mb-0">어떤 물건인가요?</h2>
        <div>
          <label className="label" htmlFor="receive-order">연결할 발주</label>
          <select id="receive-order" className="input min-h-11 text-base" value={draft.orderId} onChange={(e) => pickOrder(e.target.value)}>
            <option value="">발주 없이 직접 입고</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.company} · {fmtDate(o.sent_at)} 승인 · 남은 품목 {o.lines.filter((l) => l.quantity > l.received).length}개
              </option>
            ))}
          </select>
          {waiting.length > 0 && (
            <div className="mt-2 space-y-2 rounded-lg bg-low-50 p-3 text-sm text-low-800">
              <p>같은 품목의 진행 중인 발주가 있습니다. 그 발주의 물건이라면 연결하세요.</p>
              {waiting.slice(0, 3).map((o) => (
                <button key={o.id} type="button" className="mr-2 min-h-11 rounded-lg border border-low-500 bg-white px-3" onClick={() => pickOrder(o.id)}>
                  {o.company} {fmtDate(o.sent_at)} 발주에 연결
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="receive-supplier">거래처</label>
            <select id="receive-supplier" className="input min-h-11 text-base" value={draft.supplierId} disabled={!!order}
              onChange={(e) => edit((d) => ({ ...d, supplierId: e.target.value }))}>
              <option value="">선택 안 함</option>
              {order && !suppliers.some((s) => s.id === order.supplier_id) && <option value={order.supplier_id}>{order.company}</option>}
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="receive-doc">문서번호 (선택)</label>
            <input id="receive-doc" className="input min-h-11 text-base" maxLength={100} autoComplete="off" value={draft.documentNo}
              onChange={(e) => edit((d) => ({ ...d, documentNo: e.target.value }))} />
          </div>
          <div>
            <label className="label" htmlFor="receive-date">문서 날짜 (선택)</label>
            <input id="receive-date" type="date" className="input min-h-11 text-base" value={draft.documentDate}
              onChange={(e) => edit((d) => ({ ...d, documentDate: e.target.value }))} />
          </div>
        </div>
        {draft.notices.length > 0 && (
          <ul role="status" className="list-disc space-y-1 rounded-lg bg-low-50 p-3 pl-7 text-sm text-low-800">
            {draft.notices.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </section>

      <section className="card space-y-4 px-4 sm:px-6" aria-labelledby="receive-input">
        <div>
          <h2 id="receive-input" className="card-title mb-1">사진이나 바코드로 채우기</h2>
          <p className="text-sm text-brand-600">아래 목록에 채워지기만 합니다. 입고 확정을 누르기 전에는 저장되지 않습니다.</p>
        </div>
        <BarcodeScanner onScan={onScan} />
        <p aria-live="polite" className="min-h-5 text-sm font-medium text-measure-700">
          {lookups > 0 ? "바코드를 확인하는 중..." : draft.scanned}
        </p>
        {unlinked.map((u) => (
          <div key={u.code} role="group" aria-label={`처음 보는 바코드 ${u.code}`} className="space-y-2 rounded-lg border border-low-500 bg-low-50 p-3">
            <p className="text-sm break-all text-low-800">
              {u.previous ? `사용 중지된 품목(${u.previous})에 연결된 바코드입니다` : "처음 보는 바코드입니다"}: <strong>{u.code}</strong> · {u.scans.length}회 스캔
            </p>
            <label className="label" htmlFor={`link-${u.code}`}>{u.previous ? "새로 연결할 품목" : "연결할 품목"}</label>
            <ItemSelect id={`link-${u.code}`} value="" items={items.filter((i) => i.active)} order={order} onChange={(itemId) => itemId && linkCode(u, itemId)} />
            <button type="button" className="min-h-11 text-sm underline" onClick={() => setUnlinked((l) => l.filter((x) => x.code !== u.code))}>
              이 스캔 제외
            </button>
          </div>
        ))}
        <PhotoCapture onRecognized={onRecognized} />
      </section>

      <section className="card space-y-4 px-4 sm:px-6" aria-labelledby="receive-lines">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="receive-lines" className="card-title mb-0">받은 품목 확인</h2>
          {order && draft.lines.some(isSkipped) && (
            <button type="button" className="btn-outline" onClick={() => edit((d) => ({
              ...d,
              lines: d.lines.map((l) => {
                const o = order.lines.find((x) => x.item_id === l.item_id);
                return isSkipped(l) && o ? { ...l, quantity: String(o.quantity - o.received) } : l;
              }),
            }))}>
              남은 수량 모두 받음
            </button>
          )}
        </div>
        {order && <p className="text-sm text-brand-600">이번에 안 온 품목은 수량을 비워 두세요. 계속 입고 대기로 남습니다.</p>}
        {hasSample && (
          <p role="status" className="rounded-lg bg-low-100 p-3 text-sm font-semibold text-low-800">
            샘플 인식 결과입니다. 실제 거래명세서를 읽은 값이 아닙니다.
          </p>
        )}
        <ul className="space-y-5">
          {draft.lines.map((l, i) => (
            <LineCard
              key={l.key} line={l} index={i} items={items} order={order} incoming={incoming(l.item_id)} today={today}
              onChange={(patch, field) => editLine(l.key, patch, field)}
              onPickItem={(itemId) => pickItem(l.key, itemId)}
              onSplit={() => edit((d) => ({
                ...d,
                lines: d.lines.flatMap((x) => (x.key === l.key ? [x, newLine({ item_id: x.item_id, unit_price: x.unit_price })] : [x])),
              }))}
              onRemove={() => edit((d) => {
                const lines = d.lines.filter((x) => x.key !== l.key);
                return { ...d, lines: lines.length ? lines : [newLine()] };
              })}
            />
          ))}
        </ul>
        <button type="button" className="btn-outline w-full sm:w-auto" onClick={() => edit((d) => ({ ...d, lines: [...d.lines, newLine()] }))}>
          + 품목 추가
        </button>
        {order && (
          <label className="flex min-h-11 items-start gap-3 border-t border-brand-100 pt-4 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={draft.closeRemainder}
              onChange={(e) => edit((d) => ({ ...d, closeRemainder: e.target.checked }))} />
            <span>나머지는 더 받지 않고 이 발주를 끝내기<span className="block text-brand-500">선택하지 않으면 안 들어온 수량은 입고 대기로 남습니다.</span></span>
          </label>
        )}
        <div>
          <label className="label" htmlFor="receive-note">메모 (선택)</label>
          <input id="receive-note" className="input min-h-11 text-base" maxLength={500} value={draft.note} onChange={(e) => edit((d) => ({ ...d, note: e.target.value }))} />
        </div>
      </section>

      {review && (
        // 나타날 때 바로 읽고 조작할 수 있게 초점을 옮긴다.
        <section
          key={review.kind} ref={(el) => { el?.focus(); }} tabIndex={-1} role="alertdialog" aria-labelledby="review-title"
          className="card space-y-3 border-2 border-low-500 px-4 sm:px-6"
        >
          <h2 id="review-title" className="card-title mb-0">확정하기 전에 확인하세요</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {review.kind === "local" && review.warnings.map((w) => <li key={w}>{w}</li>)}
            {review.kind === "server" && review.over.map((o) => (
              <li key={o.item_id}>
                <strong>{o.name} {o.spec}</strong>{" "}
                {o.ordered === 0
                  ? `이 발주에 없는 품목입니다. ${o.incoming}${o.unit}을(를) 받습니다.`
                  : `발주 ${o.ordered}${o.unit} 중 ${o.received}${o.unit} 입고됨, 이번에 ${o.incoming}${o.unit}을(를) 받으면 ${o.received + o.incoming - o.ordered}${o.unit} 초과합니다.`}
              </li>
            ))}
            {review.kind === "server" && review.duplicates.map((d) => (
              <li key={d.receipt_id}>
                문서번호 <strong>{d.document_no}</strong>은(는) {fmtDate(d.created_at)}에 이미 입고한 기록이 있습니다. 같은 문서라면 재고가 두 번 늘어납니다.
                {d.order_id && <> <Link className="link" href={`/orders/${d.order_id}`} target="_blank">기록 보기</Link></>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={pending} onClick={() => send(review.kind === "server" ? { ...review.input, confirmed: true } : review.input)}>
              {pending ? "저장 중..." : "확인했습니다, 입고 확정"}
            </button>
            <button type="button" className="btn-outline" onClick={() => setReview(null)}>돌아가서 수정</button>
          </div>
        </section>
      )}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-brand-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          {error && <p role="alert" className="w-full text-sm text-low-700">{error}</p>}
          <button type="button" className="btn-outline" onClick={() => { if (!dirty || confirm("입력한 내용을 버릴까요? 재고에는 반영되지 않습니다.")) onDiscard(); }}>
            취소
          </button>
          <button type="button" className="btn flex-1" disabled={pending || lookups > 0 || !!review} onClick={submit}>
            {pending ? "저장 중..." : `입고 확정 (${active.filter((l) => l.quantity).length}줄)`}
          </button>
        </div>
      </div>
    </fieldset>
  );
}
