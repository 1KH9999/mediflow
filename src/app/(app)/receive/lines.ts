// 입고 검토 화면의 줄 편집 규칙. 화면과 분리해 두어 수동·사진·바코드가 같은 규칙을 쓴다.
import type { RecognizedLine, ScannedCode } from "@/lib/receipt-types";

export type ReceiveItem = { id: string; name: string; spec: string | null; unit: string; active: boolean };
export type OpenOrder = {
  id: string;
  supplier_id: string;
  company: string;
  sent_at: string | null;
  lines: { item_id: string; quantity: number; received: number }[];
};

export type Line = {
  key: string;
  item_id: string;
  quantity: string;
  lot_no: string;
  expiry_date: string;
  unit_price: string;
  /** 발주에서 불러온 줄. 수량을 비워 두면 이번에 안 들어온 것으로 본다. */
  fromOrder: boolean;
  /** 이 줄을 만든 바코드와 당시 연결 품목 */
  scan: { key: string; code: string; item_id: string } | null;
  /** 품목을 바꿨을 때 바코드 연결도 바꿀지 */
  relink: boolean;
  recognized: (RecognizedLine & { sample: boolean }) | null;
  /** 아직 확인하지 않은 인식 필드 */
  uncertain: string[];
};

let seq = 0;
export const newLine = (patch: Partial<Line> = {}): Line => ({
  key: `l${++seq}`, item_id: "", quantity: "", lot_no: "", expiry_date: "", unit_price: "",
  fromOrder: false, scan: null, relink: false, recognized: null, uncertain: [], ...patch,
});

const untouched = (l: Line) => !l.quantity && !l.lot_no && !l.expiry_date && !l.unit_price && !l.scan && !l.recognized;
/** 저장할 때 건너뛰는 줄: 수량을 안 적은 발주 줄 */
export const isSkipped = (l: Line) => l.fromOrder && untouched(l);

/** 같은 품목의 내용 있는 줄이 생기면 비어 있는 발주 줄은 치운다. */
export function dropFilledSeeds(lines: Line[]) {
  return lines.filter((l) => !isSkipped(l) || !lines.some((o) => o !== l && o.item_id === l.item_id && !isSkipped(o)));
}

/** 발주를 바꾸면 입력한 줄은 남기고 비어 있는 발주 줄만 새로 채운다. */
export function seedFromOrder(lines: Line[], order: OpenOrder | undefined) {
  const kept = lines.filter((l) => !isSkipped(l) && !(untouched(l) && !l.item_id)).map((l) => ({ ...l, fromOrder: false }));
  const seeds = (order?.lines ?? [])
    .filter((o) => o.quantity > o.received && !kept.some((l) => l.item_id === o.item_id))
    .map((o) => newLine({ item_id: o.item_id, fromOrder: true }));
  const next = [...kept, ...seeds];
  return next.length ? next : [newLine()];
}

/** 의도한 스캔 한 번을 반영한다. 같은 코드·LOT·유효기간이면 수량에 1을 더한다. */
export function applyScan(lines: Line[], scan: ScannedCode, linkedItem: string) {
  const scanKey = JSON.stringify([scan.code, scan.lot_no, scan.expiry_date]);
  // 이 화면에서 연결을 바꾸기로 한 코드는 바꾼 품목을 따른다.
  const itemId = lines.find((l) => l.relink && l.scan?.code === scan.code)?.item_id || linkedItem;
  const sameLot = (l: Line) =>
    (scan.lot_no === null || l.lot_no.trim() === scan.lot_no) && (scan.expiry_date === null || l.expiry_date === scan.expiry_date);
  const target =
    lines.find((l) => l.scan?.key === scanKey && l.item_id === itemId && sameLot(l)) ??
    lines.find((l) => l.item_id === itemId && l.lot_no.trim() === (scan.lot_no ?? "") && l.expiry_date === (scan.expiry_date ?? "") && !isSkipped(l)) ??
    lines.find((l) => l.item_id === itemId && isSkipped(l)) ??
    lines.find((l) => !l.item_id && untouched(l));
  const mark = { key: scanKey, code: scan.code, item_id: linkedItem };
  const line: Line = target
    ? {
        ...target,
        item_id: itemId,
        quantity: String((Number(target.quantity) || 0) + 1),
        lot_no: target.lot_no || (scan.lot_no ?? ""),
        expiry_date: target.expiry_date || (scan.expiry_date ?? ""),
        scan: target.scan ?? mark,
      }
    : newLine({ item_id: itemId, quantity: "1", lot_no: scan.lot_no ?? "", expiry_date: scan.expiry_date ?? "", scan: mark });
  return { lines: target ? lines.map((l) => (l === target ? line : l)) : [...lines, line], line };
}

const squash = (s: string | null | undefined) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}.]/gu, "");

function bigrams(s: string) {
  const set = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

/** 문서 품명과 비슷한 품목 후보. exact는 품명과 규격이 정확히 같은 품목이 하나일 때만 준다. */
export function matchItems(r: { name: string; spec: string | null }, items: ReceiveItem[]) {
  const doc = squash(r.name) + squash(r.spec);
  const docName = squash(r.name);
  if (!docName) return { exact: null, candidates: [] as ReceiveItem[] };
  const exact = items.filter((i) => squash(i.name) + squash(i.spec) === doc);
  const docPairs = bigrams(doc);
  const candidates = items
    .map((i) => {
      const name = squash(i.name);
      const pairs = bigrams(name + squash(i.spec));
      let shared = 0;
      for (const p of pairs) if (docPairs.has(p)) shared++;
      const dice = (2 * shared) / Math.max(1, pairs.size + docPairs.size);
      const contains = name && (docName.includes(name) || name.includes(docName)) ? 0.5 : 0;
      return { i, score: dice + contains };
    })
    .filter((x) => x.score >= 0.3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.i);
  return { exact: exact.length === 1 ? exact[0] : null, candidates };
}

/** 인식 결과를 줄로 바꾼다. 문서에 없는 값은 빈칸으로 둔다. */
export function fromRecognized(r: RecognizedLine, sample: boolean, items: ReceiveItem[]): Line {
  return newLine({
    item_id: matchItems(r, items).exact?.id ?? "",
    quantity: r.quantity === null ? "" : String(r.quantity),
    lot_no: r.lot_no ?? "",
    expiry_date: r.expiry_date ?? "",
    unit_price: r.unit_price === null ? "" : String(r.unit_price),
    recognized: { ...r, sample },
    uncertain: r.uncertain,
  });
}

/** 상호 비교용: 주식회사 표기와 공백을 뺀다. */
export const companyKey = (s: string) => squash(s.replace(/\(주\)|㈜|주식회사/g, ""));
