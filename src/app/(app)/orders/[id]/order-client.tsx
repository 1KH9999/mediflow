"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CHANNEL_LABEL, DELIVERY_TEXT, type Channel, type DeliveryState } from "@/lib/delivery/channels";
import { fmtDateTime } from "@/lib/format";
import { approveOrder, cancelOrder, resendOrder, saveDraft } from "../actions";

export type OrderLine = {
  id: string;
  quantity: number;
  received_quantity: number | null;
  received_expiry: string | null;
  received_lot: string | null;
  items: { id: string; name: string; spec: string | null; unit: string; safety_stock: number };
};

function Msg({ error, info }: { error?: string; info?: string }) {
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (info) return <p className="text-sm text-emerald-700">{info}</p>;
  return null;
}

export function DraftEditor({
  orderId,
  lines,
  note: initialNote,
  channels,
  defaultSelected,
}: {
  orderId: string;
  lines: OrderLine[];
  note: string;
  channels: { channel: Channel; recipient: string; configured: boolean }[];
  defaultSelected: Channel[];
}) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, String(l.quantity)])),
  );
  const [note, setNote] = useState(initialNote);
  const [selected, setSelected] = useState<Channel[]>(defaultSelected);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  const payload = () => lines.map((l) => ({ id: l.id, quantity: Number(qty[l.id] || 0) }));
  const willSend = channels.some((c) => c.configured && selected.includes(c.channel));
  const remaining = payload().filter((l) => l.quantity > 0).length;

  return (
    <section className="card space-y-4">
      <div className="overflow-x-auto overflow-y-hidden">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">품목</th>
              <th className="th w-44">발주 수량</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="td">
                  {l.items.name} <span className="text-brand-500">{l.items.spec}</span>
                </td>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      className="input w-20 text-right"
                      value={qty[l.id]}
                      onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                    />
                    <span className="whitespace-nowrap text-sm text-brand-500">{l.items.unit}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-xs text-brand-500">수량을 0으로 하면 이번 발주에서 빠집니다.</p>
      </div>
      <div>
        <label className="label">요청사항 (메시지에 함께 전달)</label>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 금요일 오전까지 부탁드립니다" />
      </div>
      <fieldset className="space-y-2">
        <legend className="label">거래처에 보낼 방법</legend>
        {channels.map((c) => (
          <label key={c.channel} className="flex min-h-11 items-center gap-3 rounded-lg border border-brand-200 px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={selected.includes(c.channel)}
              onChange={(e) =>
                setSelected(e.target.checked ? [...selected, c.channel] : selected.filter((x) => x !== c.channel))
              }
            />
            <span className="min-w-0 break-all">
              {CHANNEL_LABEL[c.channel]} <span className="text-brand-500">{c.recipient}</span>
              {!c.configured && <span className="block text-xs text-low-700">설정 전이라 실제로 발송되지 않습니다.</span>}
            </span>
          </label>
        ))}
        <p className="text-xs text-brand-500">
          {selected.length === 0
            ? "자동으로 보내지 않습니다. 승인 후 나오는 메시지와 링크를 복사해 직접 전달하세요."
            : "발송에 실패해도 승인은 유지되며, 실패한 방식만 다시 보낼 수 있습니다."}
        </p>
      </fieldset>
      <Msg {...msg} />
      <div className="flex flex-wrap gap-2">
        <button
          className="btn"
          disabled={pending || remaining === 0}
          onClick={() =>
            start(async () => {
              const r = await approveOrder(orderId, payload(), note, selected);
              if ("error" in r && r.error) setMsg({ error: r.error });
              else if ("warning" in r && r.warning) setMsg({ error: r.warning });
              router.refresh();
            })
          }
        >
          {willSend ? "승인하고 거래처에 발송" : "승인하고 메시지 만들기"}
        </button>
        <button
          className="btn-outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveDraft(orderId, payload(), note);
              setMsg("error" in r ? { error: r.error } : { info: "저장했습니다." });
              router.refresh();
            })
          }
        >
          임시 저장
        </button>
        <button
          className="btn-danger ml-auto"
          disabled={pending}
          onClick={() => {
            if (confirm("이 발주안을 취소할까요?")) start(async () => setMsg(await cancelOrder(orderId)));
          }}
        >
          발주안 취소
        </button>
      </div>
    </section>
  );
}

export type DeliveryRow = {
  channel: Channel;
  recipient: string | null;
  configured: boolean;
  previous: string | null;
  state: DeliveryState;
  error: string | null;
  mock: boolean;
  at: string | null;
};

/** 채널별 발송 상태와 재시도, 메시지 복사, 발주 취소 */
export function DeliveryPanel({
  orderId,
  body,
  rows,
  canSend,
  canCancel,
}: {
  orderId: string;
  body?: string;
  rows: DeliveryRow[];
  canSend: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  const send = (row: DeliveryRow) => {
    const label = CHANNEL_LABEL[row.channel];
    const question =
      row.state === "accepted"
        ? `이미 ${label} 발송이 접수되었습니다. 한 번 더 보내면 중복 발주로 오해할 수 있습니다. 그래도 보낼까요?`
        : row.state === "unknown"
          ? "이전 요청이 접수되었을 수도 있습니다. 거래처와 발송사 내역을 확인하셨나요?"
          : `${label}(으)로 발주 메시지를 보낼까요?`;
    if (!confirm(question)) return;
    start(async () => {
      try {
        const r = await resendOrder(orderId, row.channel, row.previous, row.state === "accepted");
        setMsg("error" in r ? { error: `${label}: ${r.error}` } : { info: `${label}: 발송사가 요청을 접수했습니다.` });
      } catch {
        setMsg({ error: "요청 결과를 받지 못했습니다. 새로고침해 발송 상태를 확인하세요." });
      }
      router.refresh();
    });
  };

  return (
    <section className="card space-y-4">
      <h2 className="card-title mb-0">발주 전달</h2>
      <ul className="divide-y divide-brand-100">
        {rows.map((r) => (
          <li key={r.channel} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{CHANNEL_LABEL[r.channel]}</span>
                <span className={DELIVERY_TEXT[r.state].className}>
                  {DELIVERY_TEXT[r.state].label}
                  {r.mock && " (모의)"}
                </span>
              </div>
              <p className="text-sm break-all text-brand-500">
                {r.recipient ?? "등록된 연락처 없음"}
                {r.at && ` · ${fmtDateTime(r.at)}`}
              </p>
              <p className="text-xs text-brand-500">
                {r.mock ? "모의 발송이라 실제로는 보내지 않았습니다." : DELIVERY_TEXT[r.state].hint}
              </p>
              {r.error && r.state !== "skipped" && <p className="text-xs text-low-700">{r.error}</p>}
              {!r.configured && r.state !== "skipped" && (
                <p className="text-xs text-low-700">발송 설정이 없어 자동으로 보낼 수 없습니다.</p>
              )}
            </div>
            {canSend && r.configured && r.recipient && (
              <button className="btn-outline" disabled={pending || r.state === "requested"} onClick={() => send(r)}>
                {r.state === "none" ? "보내기" : r.state === "accepted" ? "한 번 더 보내기" : "다시 보내기"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {body && <pre className="whitespace-pre-wrap break-words rounded-md bg-brand-50 p-3 text-sm">{body}</pre>}
      <Msg {...msg} />
      <div className="flex flex-wrap gap-2">
        {body && (
          <button
            className="btn-outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(body);
                setMsg({ info: "메시지를 복사했습니다. 카톡이나 메일에 붙여넣어 보내세요." });
              } catch {
                setMsg({ error: "복사하지 못했습니다. 위 메시지를 길게 눌러 직접 복사해 주세요." });
              }
            }}
          >
            메시지 복사
          </button>
        )}
        {canCancel ? (
          <button
            className="btn-danger ml-auto"
            disabled={pending}
            onClick={() => {
              if (confirm("발주를 취소할까요? 거래처에는 자동으로 알리지 않으니 직접 연락해 주세요."))
                start(async () => setMsg(await cancelOrder(orderId)));
            }}
          >
            발주 취소
          </button>
        ) : (
          <p className="text-sm text-brand-500">입고를 시작한 발주는 다시 보내거나 취소할 수 없습니다.</p>
        )}
      </div>
    </section>
  );
}
