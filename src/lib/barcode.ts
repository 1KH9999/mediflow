import type { ScannedCode } from "@/lib/receipt-types";

/**
 * 바코드 해석 (순수 함수).
 *
 * 품목 연결 키(code) 규칙
 *  - 체크디지트가 맞는 8·12·13·14자리 숫자(EAN-8, UPC-A, EAN-13, GTIN-14)는 앞을 0으로 채운 14자리로 통일한다.
 *    그래서 EAN-13 8801234567893 과 GS1 (01)08801234567893 은 같은 품목으로 연결된다.
 *    포장 단위가 다른 GTIN-14(첫 자리가 1~9)는 다른 상품 코드이므로 합치지 않는다.
 *  - 13·14자리 숫자인데 체크디지트가 틀리면 잘못 읽은 것으로 보고 거절한다.
 *  - 8·12자리 숫자는 원내 번호일 수 있어, 체크디지트가 틀려도 원문 그대로 쓴다.
 *  - 그 밖의 코드는 원문 그대로 쓴다.
 *
 * LOT·유효기간은 바코드에 명확히 적힌 경우에만 채운다. 애매하면 null로 두고 warnings에 이유를 남긴다.
 */

export type BarcodeParseResult =
  | { ok: true; code: ScannedCode; warnings: string[] }
  | { ok: false; error: string };

const GS = "\x1d";
const MAX_LENGTH = 500;
/** GS1 데이터임을 뜻하는 심볼로지 식별자: DataMatrix, GS1-128, QR, DataBar, DotCode */
const GS1_PREFIXES = new Set(["]d2", "]C1", "]Q3", "]e0", "]J1"]);

type AiSpec = {
  ai: string;
  /** 구분자 없이 길이가 정해진 AI */
  fixed: boolean;
  max: number;
};

/** 구분자(FNC1) 없이 이어 쓸 수 있는 AI. 앞 두 자리로 [AI 자릿수, 값 길이]가 정해진다. */
const FIXED: Record<string, [number, number]> = {
  "00": [2, 18], "01": [2, 14], "02": [2, 14], "03": [2, 14], "04": [2, 16],
  "11": [2, 6], "12": [2, 6], "13": [2, 6], "14": [2, 6], "15": [2, 6],
  "16": [2, 6], "17": [2, 6], "18": [2, 6], "19": [2, 6], "20": [2, 2],
  "31": [4, 6], "32": [4, 6], "33": [4, 6], "34": [4, 6], "35": [4, 6], "36": [4, 6],
  "41": [3, 13],
};

/** 구분자로 끝나야 하는 AI의 최대 길이. 목록에 없으면 해석을 멈춘다. */
const VARIABLE: Record<string, number> = {
  "10": 20, "21": 20, "22": 20, "30": 8, "37": 8, "90": 30,
  "235": 28, "240": 30, "241": 30, "242": 6, "243": 20, "250": 30, "251": 30, "253": 30, "254": 20, "255": 25,
  "400": 30, "401": 30, "402": 17, "403": 30, "420": 20, "421": 12, "422": 3, "423": 15, "424": 3, "425": 15, "426": 3, "427": 3,
  "710": 20, "711": 20, "712": 20, "713": 20, "714": 20, "715": 20, "716": 20, "717": 20,
  "7001": 13, "7002": 30, "7003": 10, "7004": 4, "7005": 12, "7006": 6, "7007": 12, "7008": 3, "7009": 10, "7010": 2, "7011": 10,
  "7020": 20, "7021": 20, "7022": 20, "7023": 30, "7040": 4, "7240": 20, "7241": 2, "7242": 25,
  "8001": 14, "8002": 20, "8003": 30, "8004": 30, "8005": 6, "8006": 18, "8007": 34, "8008": 12, "8009": 50, "8010": 30,
  "8011": 12, "8012": 20, "8013": 25, "8017": 18, "8018": 18, "8019": 10, "8020": 25, "8026": 18, "8030": 90,
  "8110": 70, "8111": 4, "8112": 70, "8200": 70,
};

function readAi(text: string): AiSpec | null {
  const two = text.slice(0, 2);
  const fixed = FIXED[two];
  if (fixed) {
    const ai = text.slice(0, fixed[0]);
    return ai.length === fixed[0] && /^\d+$/.test(ai) ? { ai, fixed: true, max: fixed[1] } : null;
  }
  if (/^9[1-9]$/.test(two)) return { ai: two, fixed: false, max: 90 };
  if (/^39[0-5]\d/.test(text)) {
    return { ai: text.slice(0, 4), fixed: false, max: [15, 18, 15, 18, 4, 6][Number(text[2])] };
  }
  if (/^703\d/.test(text) || /^723\d/.test(text)) return { ai: text.slice(0, 4), fixed: false, max: 30 };
  for (const length of [2, 3, 4]) {
    const ai = text.slice(0, length);
    if (ai.length === length && VARIABLE[ai]) return { ai, fixed: false, max: VARIABLE[ai] };
  }
  return null;
}

export function isValidGtin(digits: string) {
  if (!/^(\d{8}|\d{12,14})$/.test(digits)) return false;
  const padded = digits.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(padded[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(padded[13]);
}

/** GS1 YYMMDD → YYYY-MM-DD. 세기는 GS1 규칙(±50년), 일자 00은 그 달의 마지막 날. 잘못된 날짜는 null. */
export function parseGs1Date(value: string, today = new Date()): string | null {
  if (!/^\d{6}$/.test(value)) return null;
  const yy = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const thisYear = today.getFullYear();
  const diff = yy - (thisYear % 100);
  let century = Math.floor(thisYear / 100);
  if (diff >= 51) century -= 1;
  else if (diff <= -50) century += 1;
  const year = century * 100 + yy;
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > lastDay) return null;
  return `${year}-${value.slice(2, 4)}-${String(day === 0 ? lastDay : day).padStart(2, "0")}`;
}

/** 구분자가 빠져 뒤 항목(날짜)이 값에 붙어 버린 것으로 보이는지 */
function hasSwallowedDate(value: string) {
  for (let i = 1; i + 8 <= value.length; i++) {
    if (!/^1[1-7]\d{6}/.test(value.slice(i)) || !parseGs1Date(value.slice(i + 2, i + 8))) continue;
    const rest = value.slice(i + 8);
    if (!rest || readAi(rest)) return true;
  }
  return false;
}

type Elements = { values: Map<string, string[]>; warnings: string[]; complete: boolean };

function add(elements: Elements, ai: string, value: string) {
  elements.values.set(ai, [...(elements.values.get(ai) ?? []), value]);
}

/** 구분자(GS)로 이어진 원문 해석 */
function parseElementString(data: string): Elements {
  const result: Elements = { values: new Map(), warnings: [], complete: true };
  const hasSeparator = data.includes(GS);
  let rest = data;
  while (rest) {
    if (rest[0] === GS) {
      rest = rest.slice(1);
      continue;
    }
    const spec = readAi(rest);
    if (!spec) {
      result.complete = false;
      result.warnings.push("바코드 일부를 해석하지 못했습니다. LOT와 유효기간을 확인하세요.");
      break;
    }
    rest = rest.slice(spec.ai.length);
    if (spec.fixed) {
      const value = rest.slice(0, spec.max);
      if (value.length < spec.max || value.includes(GS)) {
        result.complete = false;
        result.warnings.push("바코드가 중간에 끊겼습니다. 다시 스캔하거나 LOT와 유효기간을 확인하세요.");
        break;
      }
      add(result, spec.ai, value);
      rest = rest.slice(spec.max);
      continue;
    }
    const end = rest.indexOf(GS);
    const value = end < 0 ? rest : rest.slice(0, end);
    rest = end < 0 ? "" : rest.slice(end + 1);
    if (!value || value.length > spec.max || (!hasSeparator && hasSwallowedDate(value))) {
      result.complete = false;
      result.warnings.push("구분 기호가 빠져 LOT와 유효기간을 나눌 수 없습니다. 포장을 보고 직접 입력하세요.");
      continue;
    }
    if (!hasSeparator && spec.ai === "10" && /.21./.test(value)) {
      result.warnings.push("LOT 뒤에 일련번호가 붙었을 수 있습니다. 포장의 LOT와 비교하세요.");
    }
    if (!hasSeparator && spec.ai === "21" && /.10./.test(value)) {
      result.warnings.push("LOT가 일련번호와 나뉘지 않았을 수 있습니다. 포장의 LOT를 확인하세요.");
    }
    add(result, spec.ai, value);
  }
  return result;
}

/** (01)…(17)…(10)… 처럼 괄호로 적힌 글자 해석 */
function parseBracketed(text: string): Elements {
  const result: Elements = { values: new Map(), warnings: [], complete: true };
  let rest = text;
  while (rest) {
    const head = /^\((\d{2,4})\)/.exec(rest);
    const spec = head && readAi(head[1]);
    if (!head || !spec || spec.ai !== head[1]) {
      result.complete = false;
      result.warnings.push("바코드 일부를 해석하지 못했습니다. LOT와 유효기간을 확인하세요.");
      break;
    }
    rest = rest.slice(head[0].length);
    // 값 안에도 괄호가 올 수 있으므로, 실제 AI가 든 괄호에서만 끊는다.
    let end = rest.length;
    for (const match of rest.matchAll(/\((\d{2,4})\)/g)) {
      if (readAi(match[1])?.ai === match[1]) {
        end = match.index;
        break;
      }
    }
    const value = rest.slice(0, end).replaceAll(GS, "").trim();
    rest = rest.slice(end);
    if (!value || value.length > spec.max || (spec.fixed && value.length !== spec.max)) {
      result.complete = false;
      result.warnings.push(`(${spec.ai}) 항목의 길이가 맞지 않아 제외했습니다.`);
      continue;
    }
    add(result, spec.ai, value);
  }
  return result;
}

/** 같은 항목이 서로 다른 값으로 두 번 나오면 고르지 않는다. */
function single(elements: Elements, ai: string, label: string, warnings: string[]) {
  const values = [...new Set(elements.values.get(ai) ?? [])];
  if (values.length > 1) warnings.push(`바코드에 ${label}이(가) 여러 개 있습니다. 직접 확인하세요.`);
  return values.length === 1 ? values[0] : null;
}

function fromElements(raw: string, elements: Elements, today: Date): BarcodeParseResult {
  const warnings = [...elements.warnings];
  const gtin = single(elements, "01", "상품 코드", warnings);
  if (!gtin) {
    return {
      ok: false,
      error: "상품 코드가 없는 바코드입니다. 같은 포장의 다른 바코드를 스캔하고 LOT와 유효기간은 직접 입력하세요.",
    };
  }
  if (!isValidGtin(gtin)) return { ok: false, error: "상품 코드의 확인 숫자가 맞지 않습니다. 다시 스캔하세요." };

  const lot = single(elements, "10", "LOT", warnings);
  let expiry: string | null = null;
  const dateText = single(elements, "17", "유효기간", warnings) ?? single(elements, "7003", "유효기간", warnings)?.slice(0, 6);
  if (dateText) {
    expiry = parseGs1Date(dateText, today);
    if (!expiry) warnings.push("유효기간 날짜가 올바르지 않습니다. 포장을 보고 직접 입력하세요.");
  }
  return {
    ok: true,
    code: { raw, code: gtin, format: "gs1", lot_no: lot?.trim() || null, expiry_date: expiry },
    warnings: [...new Set(warnings)],
  };
}

/** 스캔하거나 입력한 글자를 해석한다. */
export function parseBarcode(input: string, today = new Date()): BarcodeParseResult {
  const raw = input.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (!raw) return { ok: false, error: "바코드를 입력하세요." };
  if (raw.length > MAX_LENGTH) return { ok: false, error: "바코드가 너무 깁니다. 상품 바코드인지 확인하세요." };

  // 리더기마다 다른 구분 기호 표기를 하나로 맞춘다.
  let data = raw.replace(/<(?:GS|FNC1)>|\{(?:GS|FNC1)\}|\[(?:GS|FNC1)\]|\u241d/gi, GS);
  const prefix = /^\][A-Za-z]\d/.exec(data)?.[0];
  if (prefix) data = data.slice(3);

  if (/^\(\d{2,4}\)/.test(data) && readAi(data.slice(1))) return fromElements(raw, parseBracketed(data), today);
  if ((prefix && GS1_PREFIXES.has(prefix)) || data.includes(GS)) {
    return fromElements(raw, parseElementString(data), today);
  }

  // 표시가 없는 경우에는 01 + 유효한 GTIN으로 시작할 때만 GS1로 본다.
  // 확인 숫자만 틀리고 뒤에 GS1 항목이 이어지면 잘못 읽은 것이므로 아래에서 오류로 처리된다.
  if (/^01\d{14}/.test(data) && (isValidGtin(data.slice(2, 16)) || /^(1[1-7]\d{6}|10|21)/.test(data.slice(16)))) {
    return fromElements(raw, parseElementString(data), today);
  }

  if (!data) return { ok: false, error: "바코드 내용이 비어 있습니다." };
  const plain = (code: string, warnings: string[] = []): BarcodeParseResult => ({
    ok: true,
    code: { raw: data, code, format: "plain", lot_no: null, expiry_date: null },
    warnings,
  });
  if (isValidGtin(data)) return plain(data.padStart(14, "0"));
  if (/^\d{13,14}$/.test(data)) return { ok: false, error: "바코드의 확인 숫자가 맞지 않습니다. 다시 스캔하거나 번호를 확인하세요." };
  if (/^(\d{8}|\d{12})$/.test(data)) return plain(data, ["표준 상품 바코드가 아닌 번호로 처리했습니다. 잘못 입력했는지 확인하세요."]);
  return plain(data);
}
