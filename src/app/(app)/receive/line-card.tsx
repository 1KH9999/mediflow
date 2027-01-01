"use client";

import { matchItems, isSkipped, type Line, type OpenOrder, type ReceiveItem } from "./lines";

const itemLabel = (i: ReceiveItem) => `${i.name}${i.spec ? ` ${i.spec}` : ""} (${i.unit})`;

export function ItemSelect({
  id, value, items, order, onChange, invalid, describedBy,
}: {
  id: string;
  value: string;
  items: ReceiveItem[];
  order?: OpenOrder;
  onChange: (itemId: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const ordered = items.filter((i) => order?.lines.some((l) => l.item_id === i.id));
  const rest = items.filter((i) => !ordered.includes(i) && (i.active || i.id === value));
  return (
    <select
      id={id}
      className={`input min-h-11 text-base ${invalid ? "border-low-500 bg-low-50" : ""}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
    >
      <option value="">품목 선택</option>
      {ordered.length > 0 && (
        <optgroup label="이 발주의 품목">
          {ordered.map((i) => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
        </optgroup>
      )}
      <optgroup label={ordered.length ? "그 밖의 품목" : "품목"}>
        {rest.map((i) => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
      </optgroup>
    </select>
  );
}

export function LineCard({
  line, index, items, order, incoming, today, onChange, onPickItem, onSplit, onRemove,
}: {
  line: Line;
  index: number;
  items: ReceiveItem[];
  order?: OpenOrder;
  /** 이 화면에서 같은 품목으로 입력한 수량 합계 */
  incoming: number;
  today: string;
  onChange: (patch: Partial<Line>, field?: string) => void;
  onPickItem: (itemId: string) => void;
  onSplit: () => void;
  onRemove: () => void;
}) {
  const item = items.find((i) => i.id === line.item_id);
  const ordered = order?.lines.find((l) => l.item_id === line.item_id);
  const remaining = ordered ? Math.max(0, ordered.quantity - ordered.received) : 0;
  const r = line.recognized;
  const candidates = r && !line.item_id ? matchItems(r, items.filter((i) => i.active)).candidates : [];
  const unitMismatch = !!(r?.unit && item && r.unit.trim() !== item.unit.trim());
  const id = (name: string) => `${line.key}-${name}`;

  /** 사진에서 온 줄의 필드 상태. 색과 글로 함께 알린다. */
  const hint = (field: "quantity" | "lot_no" | "expiry_date" | "unit_price") => {
    if (!r) return null;
    if (line.uncertain.includes(field)) return "확인 필요";
    return r[field] === null && !line[field] ? "문서에 없음" : null;
  };
  const field = (name: "quantity" | "lot_no" | "expiry_date" | "unit_price", label: string, input: React.InputHTMLAttributes<HTMLInputElement>) => {
    const h = hint(name);
    return (
      <div className="min-w-0">
        <label htmlFor={id(name)} className="mb-1 block text-xs text-brand-600">
          {label} {h && <strong id={id(`${name}-hint`)} className="text-low-800">{h}</strong>}
        </label>
        <input
          id={id(name)}
          className={`input min-h-11 min-w-0 text-base ${h ? "border-low-500 bg-low-50" : ""}`}
          aria-describedby={h ? id(`${name}-hint`) : undefined}
          value={line[name]}
          onChange={(e) => onChange({ [name]: e.target.value }, name)}
          {...input}
        />
      </div>
    );
  };

  return (
    <li id={line.key} tabIndex={-1} className="space-y-3 border-t border-brand-100 pt-4 first:border-t-0 first:pt-0" aria-label={`${index + 1}번째 입고 줄${item ? ` ${item.name}` : ""}`}>
      {r && (
        <div className="rounded-lg bg-brand-50 p-3 text-sm break-words">
          {r.sample && <strong className="badge mr-2 bg-low-100 text-low-800">샘플</strong>}
          <span className="text-brand-500">문서 내용 </span>
          {r.name || "품명 없음"} {r.spec} · {r.quantity ?? "수량 없음"} {r.unit}
          {(line.uncertain.includes("name") || line.uncertain.includes("spec")) && <strong className="ml-1 text-low-800">품명·규격 확인 필요</strong>}
        </div>
      )}

      <div>
        <label htmlFor={id("item")} className="mb-1 block text-xs text-brand-600">품목</label>
        <ItemSelect id={id("item")} value={line.item_id} items={items} order={order} onChange={onPickItem} invalid={!!r && !line.item_id} />
        {r && !line.item_id && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {candidates.length ? <span className="text-brand-600">비슷한 품목</span> : <span className="text-low-800">비슷한 품목이 없습니다. 목록에서 고르거나 품목을 먼저 등록하세요.</span>}
            {candidates.map((c) => (
              <button key={c.id} type="button" className="min-h-11 rounded-lg border border-brand-200 px-3 text-left hover:bg-brand-50" onClick={() => onPickItem(c.id)}>
                {itemLabel(c)}
              </button>
            ))}
          </div>
        )}
        {order && item && (
          <p className={`mt-1 text-xs ${incoming > remaining ? "font-semibold text-low-800" : "text-brand-500"}`}>
            {ordered
              ? `발주 ${ordered.quantity} · 입고됨 ${ordered.received} · 남음 ${remaining}${item.unit}${incoming > remaining ? ` → 이번 입력 ${incoming}${item.unit}, 초과` : ""}`
              : "이 발주에 없는 품목입니다."}
          </p>
        )}
        {line.scan && (
          <p className="mt-1 text-xs break-all text-brand-500">바코드 {line.scan.code} · 스캔 1회 = 1{item?.unit}</p>
        )}
        {line.scan && line.item_id && line.item_id !== line.scan.item_id && (
          <label className="mt-1 flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={line.relink} onChange={(e) => onChange({ relink: e.target.checked })} />
            앞으로 이 바코드를 {item?.name}(으)로 연결
          </label>
        )}
        {unitMismatch && (
          <p role="status" className="mt-2 rounded-lg bg-low-50 p-2 text-sm text-low-800">
            문서 단위는 {r?.unit}, 재고 단위는 {item?.unit}입니다. 수량을 {item?.unit} 기준으로 바꿔 입력하세요.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {field("quantity", `수량${item ? ` (${item.unit})` : ""}`, {
          type: "number", min: 1, inputMode: "numeric", placeholder: isSkipped(line) ? "미입고" : "",
        })}
        {field("expiry_date", "유효기간", { type: "date" })}
        {field("lot_no", "LOT", { maxLength: 100, autoComplete: "off" })}
        {field("unit_price", "단가 (원, 선택)", { type: "number", min: 0, step: "any", inputMode: "decimal" })}
      </div>
      {line.expiry_date && line.expiry_date < today && <p className="text-sm text-low-800">유효기간이 지난 날짜입니다.</p>}

      <div className="flex gap-4 text-sm">
        <button type="button" className="min-h-11 text-brand-600 underline disabled:opacity-40" disabled={!line.item_id} onClick={onSplit}>
          다른 LOT 추가
        </button>
        <button type="button" className="ml-auto min-h-11 text-low-700 underline" onClick={onRemove} aria-label={`${index + 1}번째 줄 삭제`}>
          줄 삭제
        </button>
      </div>
    </li>
  );
}
