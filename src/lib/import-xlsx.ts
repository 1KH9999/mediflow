// 업로드된 XLSX를 읽는 서버 전용 모듈.
// 외부에서 온 파일이므로 exceljs 로 통째로 펼치지 않고 필요한 부분만 크기 제한 안에서 읽는다.
// (exceljs 는 병합 범위·이름 정의·그림까지 모두 펼쳐 작은 파일로도 메모리가 폭증할 수 있다.)
import { inflateRawSync } from "node:zlib";

const MAX_INFLATED = 30 * 1024 * 1024; // 압축을 푼 XML 합계
const MAX_ENTRIES = 2000;
const MAX_SHEETS = 30;
const MAX_SHEET_ROWS = 5000; // 값이 있는 행
const MAX_COLS = 200;
const MAX_CELLS = 300_000;
const MAX_MERGED = 100_000;

/** 사용자에게 그대로 보여줄 수 있는 파일 오류 */
export class ImportFileError extends Error {}

export type Cell = {
  kind: "text" | "number" | "date" | "bool" | "error";
  /** 화면 표시와 글자 항목에 쓰는 값 */
  text: string;
  num?: number;
  /** kind=date 일 때 YYYY-MM-DD */
  date?: string;
  /** 표시 형식에 일(日) 또는 연도가 빠진 날짜 */
  partial?: "month" | "noyear";
  formula?: boolean;
  /** 저장된 계산값을 믿을 수 없는 수식이면 그 이유 */
  unsafe?: string;
};

export type Sheet = {
  name: string;
  hidden: boolean;
  /** 이 시트만 읽지 못했을 때의 이유 (다른 시트는 계속 쓸 수 있다) */
  error?: string;
  columnCount: number;
  rows: Map<number, Map<number, Cell>>;
  hiddenRows: Set<number>;
  merges: { top: number; left: number; bottom: number; right: number }[];
};

// ───────── ZIP ─────────

type Entry = { method: number; offset: number; size: number; flags: number };

function openZip(buf: Buffer) {
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0xd0cf11e0)
    throw new ImportFileError("암호가 걸렸거나 구형(.xls) 파일입니다. 암호를 풀고 .xlsx 형식으로 저장해 주세요.");
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ImportFileError("엑셀 파일을 읽을 수 없습니다. .xlsx 형식인지 확인해 주세요.");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) throw new ImportFileError("파일 구성이 너무 복잡합니다. 재고 시트만 새 파일로 저장해 주세요.");
  const entries = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ImportFileError("손상된 엑셀 파일입니다.");
    const nameLen = buf.readUInt16LE(p + 28);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen).replace(/\\/g, "/").replace(/^\//, "");
    entries.set(name.toLowerCase(), {
      flags: buf.readUInt16LE(p + 8),
      method: buf.readUInt16LE(p + 10),
      size: buf.readUInt32LE(p + 20),
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  let budget = MAX_INFLATED;
  return (path: string): string | null => {
    const e = entries.get(path.toLowerCase());
    if (!e) return null;
    if (e.flags & 1) throw new ImportFileError("암호가 걸린 파일입니다. 암호를 풀고 다시 저장해 주세요.");
    if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw new ImportFileError("손상된 엑셀 파일입니다.");
    const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
    if (start + e.size > buf.length) throw new ImportFileError("손상된 엑셀 파일입니다.");
    const raw = buf.subarray(start, start + e.size);
    let data: Buffer;
    if (e.method === 0) data = raw;
    else if (e.method === 8) {
      // 파일에 적힌 크기는 믿지 않고 실제로 푼 크기로 제한한다.
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.max(1, budget) });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE")
          throw new ImportFileError("압축을 푼 내용이 너무 큽니다. 재고 시트만 새 파일로 저장해 주세요.");
        throw new ImportFileError("손상된 엑셀 파일입니다.");
      }
    } else throw new ImportFileError("지원하지 않는 압축 방식의 파일입니다.");
    budget -= data.length;
    if (budget < 0) throw new ImportFileError("압축을 푼 내용이 너무 큽니다. 재고 시트만 새 파일로 저장해 주세요.");
    if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff))
      throw new ImportFileError("지원하지 않는 문자 인코딩의 파일입니다. 엑셀에서 다시 저장해 주세요.");
    return data.toString("utf8");
  };
}

// ───────── XML ─────────

type Attrs = Record<string, string>;
type Handler = {
  open?: (name: string, attrs: () => Attrs) => void;
  close?: (name: string) => void;
  text?: (s: string) => void;
};

function decodeXml(s: string) {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, named) => {
    if (named) return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[String(named).toLowerCase()] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const localName = (s: string) => s.slice(s.indexOf(":") + 1);

function parseAttrs(s: string): Attrs {
  const out: Attrs = Object.create(null);
  let i = 0;
  for (;;) {
    const eq = s.indexOf("=", i);
    if (eq < 0) return out;
    let q = eq + 1;
    while (s[q] === " " || s[q] === "\n" || s[q] === "\t" || s[q] === "\r") q++;
    const quote = s[q];
    if (quote !== '"' && quote !== "'") return out;
    const end = s.indexOf(quote, q + 1);
    if (end < 0) return out;
    out[s.slice(i, eq).trim()] = decodeXml(s.slice(q + 1, end));
    i = end + 1;
  }
}

/** DTD를 지원하지 않는 작은 XML 읽기. 외부 개체나 사용자 정의 개체는 펼치지 않는다. */
function scanXml(xml: string, h: Handler) {
  let i = 0;
  const bad = () => new ImportFileError("손상된 엑셀 파일입니다.");
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (lt > i) h.text?.(decodeXml(xml.slice(i, lt)));
    if (xml.startsWith("<!--", lt)) {
      const e = xml.indexOf("-->", lt + 4);
      if (e < 0) throw bad();
      i = e + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const e = xml.indexOf("]]>", lt + 9);
      if (e < 0) throw bad();
      h.text?.(xml.slice(lt + 9, e));
      i = e + 3;
      continue;
    }
    if (xml[lt + 1] === "!") throw new ImportFileError("지원하지 않는 형식의 파일입니다. 엑셀에서 다시 저장해 주세요.");
    let gt = lt + 1;
    let quote = 0;
    for (; gt < xml.length; gt++) {
      const c = xml.charCodeAt(gt);
      if (quote) { if (c === quote) quote = 0; }
      else if (c === 34 || c === 39) quote = c;
      else if (c === 62) break;
    }
    if (gt >= xml.length) throw bad();
    i = gt + 1;
    if (xml[lt + 1] === "?") continue;
    if (xml[lt + 1] === "/") {
      h.close?.(localName(xml.slice(lt + 2, gt).trim()));
      continue;
    }
    const self = xml[gt - 1] === "/";
    const body = xml.slice(lt + 1, self ? gt - 1 : gt);
    let n = 0;
    while (n < body.length && body.charCodeAt(n) > 32) n++;
    const name = localName(body.slice(0, n));
    h.open?.(name, () => parseAttrs(body.slice(n)));
    if (self) h.close?.(name);
  }
}

const decodeEscapes = (s: string) =>
  s.includes("_x") ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : s;

// ───────── 날짜 서식 ─────────

type DateFormat = "day" | "month" | "noyear";

const BUILTIN_DATES: Record<number, DateFormat> = {
  14: "day", 15: "day", 16: "noyear", 17: "month", 22: "day", 27: "day", 28: "noyear", 29: "noyear", 30: "day", 31: "day",
  34: "day", 35: "day", 36: "day", 50: "day", 57: "day", 58: "noyear",
};

function dateFormat(code: string): DateFormat | null {
  const f = code.split(";")[0].replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, "").toLowerCase();
  const y = f.includes("y") || /\be/.test(f);
  const d = f.includes("d");
  if (y) return d ? "day" : "month";
  return d ? "noyear" : null;
}

export function serialToDate(serial: number, date1904: boolean) {
  const ms = Date.UTC(1899, 11, 30) + (Math.floor(serial) + (date1904 ? 1462 : 0)) * 86_400_000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() > 9999 ? null : d.toISOString().slice(0, 10);
}

// ───────── 주소 ─────────

function parseRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const c of m[1]) col = col * 26 + c.charCodeAt(0) - 64;
  return { row: Number(m[2]), col };
}

export function columnLetter(n: number) {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ───────── 통합문서 ─────────

const VOLATILE = /\b(?:TODAY|NOW|RAND|RANDBETWEEN|RANDARRAY|OFFSET|INDIRECT|CELL|INFO)\s*\(/i;

/** only 를 주면 그 이름의 시트만 읽는다. */
export function readWorkbook(data: ArrayBuffer | Uint8Array, only?: string): Sheet[] {
  const read = openZip(data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength));

  const rels = (path: string) => {
    const out = new Map<string, { target: string; type: string }>();
    const slash = path.lastIndexOf("/");
    const dir = path.slice(0, slash + 1);
    const xml = read(`${dir}_rels/${path.slice(slash + 1)}.rels`);
    if (xml) scanXml(xml, { open: (name, attrs) => {
      if (name !== "Relationship") return;
      const a = attrs();
      if (a.TargetMode === "External" || !a.Target) return;
      const parts: string[] = [];
      for (const s of (a.Target.startsWith("/") ? a.Target.slice(1) : dir + a.Target).split("/")) {
        if (s === "..") parts.pop();
        else if (s && s !== ".") parts.push(s);
      }
      out.set(a.Id, { target: parts.join("/"), type: a.Type ?? "" });
    } });
    return out;
  };

  const bookPath = [...rels("").values()].find((r) => r.type.endsWith("/officeDocument"))?.target ?? "xl/workbook.xml";
  const book = read(bookPath);
  if (!book) throw new ImportFileError("엑셀 파일을 읽을 수 없습니다. .xlsx 형식인지 확인해 주세요.");
  const bookRels = rels(bookPath);

  let date1904 = false;
  let needsCalc = false;
  const refs: { name: string; path: string; hidden: boolean }[] = [];
  scanXml(book, { open: (name, attrs) => {
    if (name === "workbookPr") date1904 = /^(?:1|true)$/.test(attrs().date1904 ?? "");
    else if (name === "calcPr") needsCalc = /^(?:1|true)$/.test(attrs().fullCalcOnLoad ?? "");
    else if (name === "sheet") {
      const a = attrs();
      const id = Object.keys(a).find((k) => k.endsWith(":id"));
      const rel = id ? bookRels.get(a[id]) : undefined;
      if (rel?.type.endsWith("/worksheet")) refs.push({ name: a.name ?? "", path: rel.target, hidden: !!a.state && a.state !== "visible" });
    }
  } });
  if (!refs.length) throw new ImportFileError("시트를 찾을 수 없습니다.");
  if (refs.length > MAX_SHEETS) throw new ImportFileError(`시트가 너무 많습니다 (최대 ${MAX_SHEETS}개). 재고 시트만 새 파일로 저장해 주세요.`);

  const relOf = (kind: string) => [...bookRels.values()].find((r) => r.type.endsWith(`/${kind}`))?.target;

  const strings: string[] = [];
  const stringXml = relOf("sharedStrings") && read(relOf("sharedStrings")!);
  if (stringXml) {
    let cur = "";
    let inT = false;
    let phonetic = false;
    scanXml(stringXml, {
      open: (n) => { if (n === "si") cur = ""; else if (n === "rPh") phonetic = true; else if (n === "t") inT = !phonetic; },
      text: (s) => { if (inT) cur += s; },
      close: (n) => { if (n === "si") strings.push(decodeEscapes(cur)); else if (n === "rPh") phonetic = false; else if (n === "t") inT = false; },
    });
  }

  const styles: { date: DateFormat | null; zeros: number }[] = [];
  const styleXml = relOf("styles") && read(relOf("styles")!);
  if (styleXml) {
    const custom = new Map<number, string>();
    let inXfs = false;
    scanXml(styleXml, {
      open: (n, attrs) => {
        if (n === "numFmt") { const a = attrs(); custom.set(Number(a.numFmtId), a.formatCode ?? ""); }
        else if (n === "cellXfs") inXfs = true;
        else if (n === "xf" && inXfs) {
          const id = Number(attrs().numFmtId ?? 0);
          const code = custom.get(id);
          const plain = code?.replace(/["\\\-\s()]/g, "") ?? "";
          styles.push({
            date: code !== undefined ? dateFormat(code) : BUILTIN_DATES[id] ?? null,
            zeros: /^0{2,15}$/.test(plain) ? plain.length : 0, // 앞자리 0을 표시하는 서식
          });
        }
      },
      close: (n) => { if (n === "cellXfs") inXfs = false; },
    });
  }

  return refs.filter((ref) => only === undefined || ref.name === only).map((ref): Sheet => {
    try {
      const xml = read(ref.path);
      if (xml === null) throw new ImportFileError("손상된 엑셀 파일입니다.");
      return readSheet(xml, ref);
    } catch (e) {
      if (!(e instanceof ImportFileError)) throw e;
      return { name: ref.name, hidden: ref.hidden, error: e.message, columnCount: 0, rows: new Map(), hiddenRows: new Set(), merges: [] };
    }
  });

  function readSheet(xml: string, ref: { name: string; hidden: boolean }): Sheet {
    const sheet: Sheet = { name: ref.name, hidden: ref.hidden, columnCount: 0, rows: new Map(), hiddenRows: new Set(), merges: [] };
    const shared = new Map<string, string>();
    let row = 0;
    let col = 0;
    let cells = 0;
    let inData = false;
    let cell: { attrs: Attrs; v: string | null; f: string | null; is: string } | null = null;
    let target: "v" | "f" | "is" | null = null;
    let fAttrs: Attrs = {};
    let phonetic = false;

    const finish = () => {
      const c = cell!;
      cell = null;
      const at = c.attrs.r ? parseRef(c.attrs.r) : { row, col: col + 1 };
      if (!at || at.row !== row) throw new ImportFileError("손상된 엑셀 파일입니다.");
      col = at.col;
      if (col > MAX_COLS) return;
      let formula = c.f;
      if (formula !== null && fAttrs.si !== undefined) {
        if (formula) shared.set(fAttrs.si, formula);
        else formula = shared.get(fAttrs.si) ?? "";
      }
      const value = toCell(c.attrs, c.v, c.is, formula);
      if (!value) return;
      if (++cells > MAX_CELLS) throw new ImportFileError(`'${ref.name}' 시트의 내용이 너무 많습니다. 재고 표만 새 파일로 저장해 주세요.`);
      let r = sheet.rows.get(row);
      if (!r) {
        if (sheet.rows.size >= MAX_SHEET_ROWS) throw new ImportFileError(`'${ref.name}' 시트의 행이 너무 많습니다 (최대 ${MAX_SHEET_ROWS}행). 재고 표만 나누어 저장해 주세요.`);
        sheet.rows.set(row, (r = new Map()));
      }
      r.set(col, value);
      sheet.columnCount = Math.max(sheet.columnCount, col);
    };

    scanXml(xml, {
      open: (n, attrs) => {
        if (n === "sheetData") inData = true;
        else if (n === "mergeCell") {
          const [a, b] = (attrs().ref ?? "").split(":").map(parseRef);
          if (a && b) sheet.merges.push({ top: a.row, left: a.col, bottom: b.row, right: b.col });
        } else if (!inData) return;
        else if (n === "row") {
          const a = attrs();
          const next = a.r ? Number(a.r) : row + 1;
          if (!Number.isInteger(next) || next <= row || next > 1_048_576) throw new ImportFileError("손상된 엑셀 파일입니다.");
          row = next;
          col = 0;
          if (/^(?:1|true)$/.test(a.hidden ?? "")) sheet.hiddenRows.add(row);
        } else if (n === "c") { cell = { attrs: attrs(), v: null, f: null, is: "" }; fAttrs = {}; }
        else if (!cell) return;
        else if (n === "v") { cell.v = ""; target = "v"; }
        else if (n === "f") { cell.f = ""; fAttrs = attrs(); target = "f"; }
        else if (n === "rPh") phonetic = true;
        else if (n === "t" && !phonetic) target = "is";
      },
      text: (s) => {
        if (!cell || !target) return;
        if (target === "v") cell.v += s;
        else if (target === "f") cell.f += s;
        else cell.is += s;
      },
      close: (n) => {
        if (n === "sheetData") inData = false;
        else if (n === "c" && cell) finish();
        else if (n === "rPh") phonetic = false;
        else if (n === "v" || n === "f" || n === "t") target = null;
      },
    });
    return sheet;
  }

  function toCell(a: Attrs, v: string | null, inline: string, formula: string | null): Cell | null {
    const extra: Pick<Cell, "formula" | "unsafe"> = {};
    if (formula !== null) {
      extra.formula = true;
      if (v === null) extra.unsafe = "계산된 값이 저장되어 있지 않습니다";
      else if (a.t === "e") extra.unsafe = `수식 오류(${v})입니다`;
      else if (needsCalc) extra.unsafe = "다시 계산해야 하는 파일이라 저장된 값을 믿을 수 없습니다";
      else if (/\[[^\]]+\][^!]*!/.test(formula)) extra.unsafe = "다른 파일을 참조하는 수식입니다";
      else if (VOLATILE.test(formula)) extra.unsafe = "열 때마다 값이 바뀌는 수식입니다";
      if (v === null) return { kind: "error", text: "", ...extra };
    }
    const text = (s: string): Cell | null =>
      s.trim() || extra.unsafe ? { kind: "text", text: s, ...extra } : null;
    switch (a.t) {
      case "s": {
        if (v === null) return null;
        const s = strings[Number(v)];
        if (s === undefined) throw new ImportFileError("손상된 엑셀 파일입니다.");
        return text(s);
      }
      case "inlineStr": return text(decodeEscapes(inline));
      case "str": return v === null ? null : text(decodeEscapes(v));
      case "b": return v === null ? null : { kind: "bool", text: v === "1" ? "TRUE" : "FALSE", ...extra };
      case "e": return { kind: "error", text: v ?? "#ERROR", ...extra };
      case "d": return v === null ? null : { kind: "date", text: v.slice(0, 10), date: v.slice(0, 10), ...extra };
    }
    if (v === null || !v.trim()) return null;
    const num = Number(v);
    if (!Number.isFinite(num)) return { kind: "error", text: v, ...extra };
    const style = styles[Number(a.s ?? 0)];
    if (style?.date && num >= 1) {
      const date = serialToDate(num, date1904);
      if (date) return {
        kind: "date", date, ...extra,
        text: style.date === "month" ? date.slice(0, 7) : date,
        ...(style.date === "day" ? {} : { partial: style.date }),
      };
    }
    const plain = Number.isInteger(num) && Math.abs(num) < 1e15 ? String(num) : v.trim();
    return { kind: "number", num, text: style?.zeros && /^\d+$/.test(plain) ? plain.padStart(style.zeros, "0") : plain, ...extra };
  }
}

/** 세로로 병합된 칸 → 값이 들어 있는 첫 행. 필요한 열과 데이터가 있는 행까지만 펼친다. */
export function verticalMerges(sheet: Sheet, cols: Set<number>, lastRow: number) {
  const out = new Map<string, number>();
  let n = 0;
  for (const m of sheet.merges) {
    if (!cols.has(m.left)) continue;
    for (let r = m.top + 1; r <= Math.min(m.bottom, lastRow); r++) {
      if (++n > MAX_MERGED) throw new ImportFileError("병합된 셀이 너무 많습니다. 병합을 풀고 다시 저장해 주세요.");
      out.set(`${r},${m.left}`, m.top);
    }
  }
  return out;
}
