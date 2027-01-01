"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  DEFAULT_OPTIONS, FIELD_LABEL, IMPORT_FIELDS, IMPORT_MAX_BYTES, suggestColumns,
  type ImportField, type ImportMapping, type ImportOptions, type ImportPlan, type ImportResult, type PlanItem, type SheetHead,
} from "@/lib/import-mapping";
import { formatPhone } from "@/lib/format";
import { confirmImport, inspectImport, previewImport } from "./actions";

type Step = "file" | "map" | "preview" | "done";
/** 열 번호 → 항목. ""는 사용 안 함, "?"는 아직 고르지 않은 모호한 열 */
type Choice = Record<number, ImportField | "" | "?">;

const STEPS: { key: Step; label: string }[] = [
  { key: "file", label: "파일" },
  { key: "map", label: "열 연결" },
  { key: "preview", label: "미리보기" },
  { key: "done", label: "완료" },
];
const PAGE = 50;

function newRequestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // http 주소로 접속한 기기에는 randomUUID 가 없다.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function initialChoice(sheet: SheetHead, header: number): Choice {
  const cells = sheet.head.find((h) => h.row === header)?.cells ?? [];
  return Object.fromEntries(suggestColumns(cells).map((c) => [c.column, c.field ?? (c.candidates.length ? "?" : "")]));
}

export function ImportWizard({ today, missing }: { today: string; missing: number }) {
  const [step, setStep] = useState<Step>("file");
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetHead[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [header, setHeader] = useState(1);
  const [choice, setChoice] = useState<Choice>({});
  const [options, setOptions] = useState<ImportOptions>(DEFAULT_OPTIONS);
  const [preview, setPreview] = useState<{ plan: ImportPlan; notes: string[]; requestId: string } | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [pending, start] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef<Step>(step);

  // 단계가 바뀌면 제목으로 초점을 옮겨 화면 낭독기와 키보드 사용자가 따라올 수 있게 한다.
  useEffect(() => {
    if (shownStep.current !== step) headingRef.current?.focus();
    shownStep.current = step;
  }, [step]);

  const sheet = sheets[sheetIdx];

  function selectSheet(list: SheetHead[], i: number) {
    setSheetIdx(i);
    setHeader(list[i].suggestedHeader);
    setChoice(initialChoice(list[i], list[i].suggestedHeader));
  }

  function reset() {
    setStep("file");
    setFile(null);
    setSheets([]);
    setPreview(null);
    setResult(null);
    setOptions(DEFAULT_OPTIONS);
    setAgreed(false);
    setError("");
    setStale(false);
  }

  function onFile(f: File | undefined) {
    setError("");
    if (!f) return;
    if (f.size > IMPORT_MAX_BYTES) return setError("파일이 너무 큽니다. 900KB 이하로 나누어 저장해 주세요.");
    if (!/\.xlsx$/i.test(f.name)) return setError(".xlsx 파일만 읽을 수 있습니다. 엑셀에서 '다른 이름으로 저장'으로 형식을 바꿔 주세요.");
    const body = new FormData();
    body.set("file", f);
    start(async () => {
      try {
        const r = await inspectImport(body);
        if ("error" in r) return setError(r.error);
        setFile(f);
        setSheets(r.sheets);
        // 품목명 열을 찾은 시트를 먼저 고른다.
        const found = r.sheets.findIndex((s) => !s.hidden && !s.error && Object.values(initialChoice(s, s.suggestedHeader)).includes("name"));
        const visible = r.sheets.findIndex((s) => !s.hidden && !s.error && s.rowCount > 0);
        selectSheet(r.sheets, Math.max(0, found >= 0 ? found : visible));
        setStep("map");
      } catch {
        setError("파일을 보내지 못했습니다. 연결을 확인하고 다시 시도해 주세요.");
      }
    });
  }

  function requestBody(opts: ImportOptions) {
    const mapping: ImportMapping = {};
    for (const [col, field] of Object.entries(choice)) if (field && field !== "?") mapping[field] = Number(col);
    const body = new FormData();
    body.set("file", file!);
    body.set("request", JSON.stringify({ sheet: sheet.name, header, mapping, options: opts }));
    return body;
  }

  function runPreview(opts: ImportOptions) {
    setError("");
    start(async () => {
      try {
        const r = await previewImport(requestBody(opts));
        if ("error" in r) return setError(r.error);
        setOptions(opts);
        setPreview({ ...r, requestId: newRequestId() });
        setAgreed(false);
        setStale(false);
        setStep("preview");
      } catch {
        setError("미리보기를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.");
      }
    });
  }

  function runConfirm() {
    if (!preview) return;
    setError("");
    start(async () => {
      try {
        const r = await confirmImport(requestBody(options), preview.requestId, preview.plan.hash, agreed);
        if ("error" in r) {
          setError(r.error);
          setStale(!!r.stale);
          return;
        }
        // await 뒤의 상태 변경은 바로 그려진다. 전환으로 묶어야 아래 품목 목록이 갱신될 때 함께 완료로 바뀐다.
        start(() => {
          setResult(r.result);
          setStep("done");
        });
      } catch {
        // 요청 번호를 그대로 두므로 다시 눌러도 두 번 반영되지 않는다.
        setError("응답을 받지 못했습니다. '등록하기'를 다시 누르면 결과를 확인합니다. 두 번 등록되지 않습니다.");
      }
    });
  }

  const index = STEPS.findIndex((s) => s.key === step);
  return (
    <div className="space-y-4" aria-busy={pending}>
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="진행 단계">
        {STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === index ? "step" : undefined}
            className={`badge ${i === index ? "bg-brand-900 text-white" : i < index ? "bg-measure-50 text-measure-700" : "bg-brand-50 text-brand-500"}`}>
            {i + 1}. {s.label}
          </li>
        ))}
      </ol>
      <h3 ref={headingRef} tabIndex={-1} className="font-semibold outline-none">
        {{ file: "사용하던 엑셀 파일을 선택하세요", map: "어느 열이 무엇인지 확인하세요", preview: "등록할 내용을 확인하세요", done: "등록을 마쳤습니다" }[step]}
      </h3>

      {step === "file" && (
        <div className="space-y-3">
          <p className="text-sm text-brand-600">
            열 순서나 제목이 달라도 됩니다. .xlsx 파일, 최대 900KB. 확정하기 전에는 아무것도 저장하지 않습니다.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className={`btn cursor-pointer focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-measure-500 ${pending ? "opacity-50" : ""}`}>
              {pending ? "파일 읽는 중..." : "엑셀 파일 선택"}
              <input type="file" className="sr-only" disabled={pending}
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <a href="/items/template" className="btn-outline">표준 양식 내려받기</a>
          </div>
        </div>
      )}

      {step === "map" && sheet && (
        <MapStep key={`${sheetIdx}:${header}`} sheets={sheets} sheetIdx={sheetIdx} header={header} choice={choice} options={options} pending={pending}
          fileName={file?.name ?? ""}
          onSheet={(i) => { setError(""); selectSheet(sheets, i); }}
          onHeader={(r) => { setHeader(r); setChoice(initialChoice(sheet, r)); }}
          onChoice={(col, v) => setChoice({ ...choice, [col]: v })}
          onOptions={setOptions} onCancel={reset} onNext={() => runPreview(options)} />
      )}

      {step === "preview" && preview && (
        <PreviewStep key={preview.requestId} plan={preview.plan} notes={preview.notes} today={today} options={options} agreed={agreed} pending={pending} stale={stale}
          onAgree={setAgreed} onOptions={runPreview} onBack={() => { setError(""); setStale(false); setStep("map"); }} onCancel={reset} onConfirm={runConfirm} />
      )}

      {step === "done" && result && (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="status">
            <Stat label="신규 품목" value={result.created} />
            <Stat label="갱신 품목" value={result.updated} />
            <Stat label="변경 없음" value={result.unchanged} />
            <Stat label="제외한 행" value={result.excluded_rows} warn={result.excluded_rows > 0} />
            <Stat label="반영한 로트" value={result.lots_changed} />
            <Stat label="새 거래처" value={result.new_suppliers} />
            <Stat label="발주안에 담긴 품목" value={result.drafted} />
          </dl>
          {result.repeated && <p className="text-sm text-brand-600">이미 처리된 요청이라 저장된 결과를 보여드립니다. 다시 반영하지 않았습니다.</p>}
          {result.drafted > 0 && (
            <p className="text-sm text-brand-600">부족한 품목은 발주안으로만 만들었습니다. <Link className="link" href="/orders">발주</Link>에서 확인하고 승인하기 전에는 거래처에 보내지 않습니다.</p>
          )}
          {missing > 0 && (
            <div className="space-y-3 rounded-xl bg-low-50 px-5 py-4 text-sm text-low-800">
              <p>안전재고나 거래처가 비어 있는 품목이 {missing}개 있습니다. 비어 있으면 부족해도 발주안이 자동으로 만들어지지 않습니다.</p>
              <Link href="/items/standards" className="btn">발주 기준 채우기</Link>
            </div>
          )}
          <button type="button" className="btn-outline" onClick={reset}>다른 파일 등록</button>
        </div>
      )}

      {error && <p role="alert" className="whitespace-pre-line text-sm text-red-600">{error}</p>}
    </div>
  );
}

function MapStep({ sheets, sheetIdx, header, choice, options, pending, fileName, onSheet, onHeader, onChoice, onOptions, onCancel, onNext }: {
  sheets: SheetHead[]; sheetIdx: number; header: number; choice: Choice; options: ImportOptions; pending: boolean; fileName: string;
  onSheet: (i: number) => void; onHeader: (row: number) => void; onChoice: (col: number, v: Choice[number]) => void;
  onOptions: (o: ImportOptions) => void; onCancel: () => void; onNext: () => void;
}) {
  const sheet = sheets[sheetIdx];
  const headCells = useMemo(() => sheet.head.find((h) => h.row === header)?.cells ?? [], [sheet, header]);
  const columns = useMemo(() => suggestColumns(headCells), [headCells]);
  const samples = sheet.head.filter((h) => h.row > header).slice(0, 3);
  // 제목도 예시 값도 없는 열은 보여주지 않는다.
  const shown = columns.filter((c) => c.header || samples.some((s) => s.cells[c.column - 1]));
  const used = Object.values(choice).filter((v) => v && v !== "?");
  const duplicate = IMPORT_FIELDS.filter((f) => used.filter((u) => u === f.key).length > 1).map((f) => f.label);
  const unresolved = shown.filter((c) => choice[c.column] === "?");
  const problem = sheet.error ? sheet.error
    : !sheet.head.length ? "이 시트의 앞부분에 내용이 없습니다. 다른 시트를 선택하세요."
    : unresolved.length ? `뜻이 여러 가지인 열이 ${unresolved.length}개 있습니다. 직접 골라 주세요.`
    : duplicate.length ? `같은 항목에 열이 두 개 이상 연결되었습니다: ${duplicate.join(", ")}`
    : !used.includes("name") ? "품목명에 해당하는 열을 골라 주세요."
    : "";

  return (
    <div className="space-y-4">
      <p className="text-sm break-all text-brand-600">{fileName}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="import-sheet">시트</label>
          <select id="import-sheet" className="input text-base" value={sheetIdx} disabled={pending} onChange={(e) => onSheet(Number(e.target.value))}>
            {sheets.map((s, i) => <option key={i} value={i}>{s.name}{s.hidden ? " (숨김)" : ""} · {s.rowCount}행</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="import-header">제목(헤더)이 있는 행</label>
          <select id="import-header" className="input text-base" value={header} disabled={pending || !sheet.head.length} onChange={(e) => onHeader(Number(e.target.value))}>
            {sheet.head.map((h) => <option key={h.row} value={h.row}>{h.row}행: {h.cells.filter(Boolean).slice(0, 5).join(" | ").slice(0, 60)}</option>)}
          </select>
        </div>
      </div>

      <ul className="divide-y divide-brand-100 rounded-xl border border-rule">
        {shown.map((c) => {
          const value = choice[c.column] ?? "";
          const id = `import-col-${c.column}`;
          return (
            <li key={c.column} className={`grid gap-2 p-3 sm:grid-cols-[1fr_220px] sm:items-center ${value === "?" ? "bg-low-50" : ""}`}>
              <div className="min-w-0">
                <label htmlFor={id} className="font-medium break-all">{c.header || `(제목 없음, ${c.column}번째 열)`}</label>
                <p className="truncate text-xs text-brand-500">예: {samples.map((s) => s.cells[c.column - 1]).filter(Boolean).join(", ") || "값 없음"}</p>
              </div>
              <div>
                <select id={id} className="input min-h-11 text-base" value={value} disabled={pending} aria-invalid={value === "?"}
                  onChange={(e) => onChoice(c.column, e.target.value as Choice[number])}>
                  {value === "?" && <option value="?" disabled>골라 주세요</option>}
                  <option value="">사용 안 함</option>
                  {IMPORT_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
                {value === "?" && <p className="mt-1 text-xs text-low-700">혹시 {c.candidates.map((k) => FIELD_LABEL[k]).join(" 또는 ")}인가요?</p>}
              </div>
            </li>
          );
        })}
      </ul>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={options.month_end} disabled={pending} onChange={(e) => onOptions({ ...options, month_end: e.target.checked })} />
        연·월만 있는 유효기간은 그 달 말일로 읽기
      </label>

      {problem && <p role="status" className="text-sm text-low-700">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={pending || !!problem} onClick={onNext}>{pending ? "확인하는 중..." : "미리보기"}</button>
        <button type="button" className="btn-outline" disabled={pending} onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}

function PreviewStep({ plan, notes, today, options, agreed, pending, stale, onAgree, onOptions, onBack, onCancel, onConfirm }: {
  plan: ImportPlan; notes: string[]; today: string; options: ImportOptions; agreed: boolean; pending: boolean; stale: boolean;
  onAgree: (v: boolean) => void; onOptions: (o: ImportOptions) => void; onBack: () => void; onCancel: () => void; onConfirm: () => void;
}) {
  const c = plan.counts;
  const errors = plan.issues.filter((i) => i.level === "error");
  const others = plan.issues.filter((i) => i.level !== "error");
  const included = plan.items.filter((i) => i.status !== "error");
  const existing = included.filter((i) => i.stock !== "initial");
  const stockChanges = existing.filter((i) => i.lots.some((l) => l.before !== l.after));
  const differs = existing.some((i) => i.file_quantity !== null && i.file_quantity !== i.current_quantity);
  const expired = included.filter((i) => i.lots.some((l) => l.after > 0 && l.expiry_date && l.expiry_date < today)).length;
  const blocked = errors.length > 0 && !options.exclude_errors;
  const nothing = c.create + c.update === 0;

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="신규 품목" value={c.create} />
        <Stat label="갱신 품목" value={c.update} />
        <Stat label="변경 없음" value={c.same} />
        <Stat label="제외되는 행" value={c.excluded_rows} warn={c.excluded_rows > 0} />
      </dl>
      <ul className="list-disc space-y-1 pl-5 text-sm text-brand-600">
        <li>아직 저장하지 않았습니다. 파일에 없는 품목은 건드리지 않습니다.</li>
        <li>파일의 빈 칸은 이미 등록된 값을 바꾸지 않습니다.</li>
        {notes.map((n) => <li key={n}>{n}</li>)}
        {c.blank_quantity > 0 && <li>현재수량이 비어 있는 품목 {c.blank_quantity}개는 수량을 반영하지 않습니다. 재고 실사 전까지 재고는 기존 값(새 품목은 0)으로 계산됩니다.</li>}
        {expired > 0 && <li className="text-low-700">유효기간이 이미 지난 재고가 있는 품목이 {expired}개입니다.</li>}
      </ul>

      {errors.length > 0 && (
        <section className="space-y-2 rounded-xl border border-low-100 bg-low-50 p-4">
          <h4 className="font-semibold text-low-800">고쳐야 할 내용 {errors.length}건</h4>
          <IssueList issues={errors} />
          <Check checked={options.exclude_errors} disabled={pending} onChange={(v) => onOptions({ ...options, exclude_errors: v })}
            label={`오류가 있는 품목은 빼고 나머지만 등록 (${c.excluded_rows}행 제외)`} />
        </section>
      )}
      {others.length > 0 && (
        <details className="rounded-xl border border-rule p-4">
          <summary className="min-h-6 cursor-pointer font-medium">확인할 내용 {others.length}건</summary>
          <div className="mt-2"><IssueList issues={others} /></div>
        </details>
      )}

      {plan.new_suppliers.length > 0 && (
        <details className="rounded-xl border border-rule p-4">
          <summary className="min-h-6 cursor-pointer font-medium">새로 등록할 거래처 {plan.new_suppliers.length}곳</summary>
          <ul className="mt-2 space-y-1 text-sm break-all">
            {plan.new_suppliers.map((s) => (
              <li key={s.phone ?? s.email}>{s.company}{s.rep_name ? ` · ${s.rep_name}` : ""} · {[formatPhone(s.phone), s.email].filter(Boolean).join(" · ")}</li>
            ))}
          </ul>
        </details>
      )}

      {(differs || options.overwrite_stock) && (
        <section className="space-y-2 rounded-xl border border-rule p-4">
          <h4 className="font-semibold">이미 등록된 품목의 재고</h4>
          <p className="text-sm text-brand-600">기본은 그대로 둡니다. 선택하면 파일에 적힌 품목만 파일과 같게 맞추며, 그 품목의 로트 중 파일에 없는 로트는 0이 됩니다.</p>
          <Check checked={options.overwrite_stock} disabled={pending} onChange={(v) => onOptions({ ...options, overwrite_stock: v })} label="기존 재고도 파일에 맞추기" />
          {options.overwrite_stock && (stockChanges.length === 0
            ? <p className="text-sm">바뀌는 기존 재고가 없습니다.</p>
            : <>
              <Paged items={stockChanges} render={(i) => (
                <li key={i.rows[0]} className="py-2">
                  <p className="font-medium break-all">{i.name} <span className="font-normal text-brand-500">{i.spec}</span></p>
                  <ul className="text-sm">{i.lots.map((l, n) => (
                    <li key={n} className={l.before === l.after ? "text-brand-500" : l.after < l.before ? "text-low-700" : "text-measure-700"}>
                      {lotLabel(l)}: {l.before} → <b>{l.after}</b> {i.unit}{l.after === 0 && l.before > 0 ? " (없어짐)" : ""}
                    </li>
                  ))}</ul>
                </li>
              )} />
              <Check checked={agreed} disabled={pending} onChange={onAgree} label={`변경 전후를 확인했습니다. 기존 품목 ${stockChanges.length}개의 재고를 바꿉니다.`} />
            </>)}
        </section>
      )}

      <section className="space-y-1">
        <Check checked={options.skip_unknown_supplier} disabled={pending} onChange={(v) => onOptions({ ...options, skip_unknown_supplier: v })} label="찾을 수 없는 거래처(이름만 있음)는 비워 두고 등록" />
        <Check checked={options.create_drafts} disabled={pending} onChange={(v) => onOptions({ ...options, create_drafts: v })} label="등록 후 부족한 품목의 발주안 만들기 (거래처에 보내지 않음)" />
      </section>

      <section>
        <h4 className="mb-1 font-semibold">품목 {included.length}개</h4>
        <Paged items={included} render={(i) => <ItemRow key={i.rows[0]} item={i} />} />
      </section>

      {blocked && <p role="status" className="text-sm text-low-700">파일을 고쳐 다시 선택하거나, 오류 품목을 빼는 선택을 해 주세요.</p>}
      {!blocked && nothing && <p role="status" className="text-sm text-low-700">새로 등록하거나 바꿀 내용이 없습니다.</p>}
      <div className="flex flex-wrap gap-2">
        {stale
          ? <button type="button" className="btn" disabled={pending} onClick={() => onOptions(options)}>{pending ? "확인하는 중..." : "다시 미리보기"}</button>
          : <button type="button" className="btn" disabled={pending || blocked || nothing || (stockChanges.length > 0 && !agreed)} onClick={onConfirm}>
              {pending ? "처리 중..." : "등록하기"}
            </button>}
        <button type="button" className="btn-outline" disabled={pending} onClick={onBack}>열 연결로</button>
        <button type="button" className="btn-outline" disabled={pending} onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}

const lotLabel = (l: { expiry_date: string | null; lot_no: string | null }) =>
  [l.expiry_date ?? "유효기간 없음", l.lot_no && `LOT ${l.lot_no}`].filter(Boolean).join(" · ");

const STATUS = {
  create: ["신규", "bg-measure-50 text-measure-700"],
  update: ["갱신", "bg-brand-100 text-brand-700"],
  same: ["변경 없음", "bg-brand-50 text-brand-500"],
  error: ["오류", "bg-low-50 text-low-800"],
} as const;

function ItemRow({ item: i }: { item: PlanItem }) {
  const [label, tone] = STATUS[i.status];
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className={`badge shrink-0 ${tone}`}>{label}</span>
      <div className="min-w-0 text-sm">
        <p className="font-medium break-all">{i.name} <span className="font-normal text-brand-500">{i.spec}</span></p>
        {i.stock === "initial" ? (
          <p className="text-brand-600">
            {i.file_quantity === null ? "수량 미입력" : i.lots.length ? i.lots.map((l) => `${lotLabel(l)} ${l.after}${i.unit}`).join(" / ") : `0${i.unit}`}
            {i.supplier && ` · ${i.supplier.company}${i.supplier.is_new ? " (새 거래처)" : ""}`}
          </p>
        ) : (
          <>
            {i.changes.map((ch) => <p key={ch.field} className="break-all text-brand-600">{ch.field}: {ch.before || "없음"} → {ch.after}</p>)}
            <p className="text-brand-600">
              현재 재고 {i.current_quantity}{i.unit}
              {i.stock === "keep"
                ? ` 유지${i.file_quantity !== null && i.file_quantity !== i.current_quantity ? ` (파일: ${i.file_quantity})` : ""}`
                : ` → ${i.lots.reduce((s, l) => s + l.after, 0)}${i.unit}`}
            </p>
          </>
        )}
      </div>
    </li>
  );
}

function IssueList({ issues }: { issues: ImportPlan["issues"] }) {
  return <Paged items={issues} render={(i, n) => <li key={n} className="py-1 text-sm break-all"><b>{i.row}행</b> {i.message}</li>} />;
}

function Paged<T>({ items, render }: { items: T[]; render: (item: T, index: number) => React.ReactNode }) {
  const [limit, setLimit] = useState(PAGE);
  return (
    <>
      <ul className="divide-y divide-brand-100">{items.slice(0, limit).map(render)}</ul>
      {items.length > limit && (
        <button type="button" className="min-h-11 text-sm underline" onClick={() => setLimit(limit + 200)}>더 보기 ({items.length - limit}개 남음)</button>
      )}
    </>
  );
}

function Check({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
      <input type="checkbox" className="size-5 shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className={`rounded-xl p-3 ${warn ? "bg-low-50" : "bg-brand-50"}`}>
      <dt className="text-xs text-brand-600">{label}</dt>
      <dd className={`text-xl font-bold ${warn ? "text-low-800" : ""}`}>{value.toLocaleString("ko-KR")}</dd>
    </div>
  );
}
