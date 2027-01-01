"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveOrder, cancelOrder, receiveOrder, resendOrder, saveDraft } from "../actions";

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
  kakaoReady,
}: {
  orderId: string;
  lines: OrderLine[];
  note: string;
  kakaoReady: boolean;
}) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, String(l.quantity)])),
  );
  const [note, setNote] = useState(initialNote);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  const payload = () => lines.map((l) => ({ id: l.id, quantity: Number(qty[l.id] || 0) }));
  const remaining = payload().filter((l) => l.quantity > 0).length;

  return (
    <section className="card space-y-4">
      <div className="overflow-x-auto">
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
      {!kakaoReady && (
        <p className="rounded-md bg-low-50 p-2 text-xs text-low-800">
          알림톡 설정 전이라 실제 카톡은 발송되지 않습니다. 승인 후 나오는 메시지를 복사해 직접 보낼 수 있습니다.
        </p>
      )}
      <Msg {...msg} />
      <div className="flex flex-wrap gap-2">
        <button
          className="btn"
          disabled={pending || remaining === 0}
          onClick={() =>
            start(async () => {
              const r = await approveOrder(orderId, payload(), note);
              if ("error" in r && r.error) setMsg({ error: r.error });
              else if ("warning" in r && r.warning) setMsg({ error: r.warning });
              router.refresh();
            })
          }
        >
          {kakaoReady ? "승인하고 거래처에 발송" : "승인하고 메시지 만들기"}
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

export function SentActions({ orderId, body, previous, canSend }: { orderId: string; body?: string; previous: string | null; canSend: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  return (
    <section className="card space-y-3">
      <h2 className="card-title mb-0">발주 메시지</h2>
      {body && <pre className="whitespace-pre-wrap rounded-md bg-brand-50 p-3 text-sm">{body}</pre>}
      <Msg {...msg} />
      <div className="flex flex-wrap gap-2">
        {body && (
          <button
            className="btn-outline"
            onClick={async () => {
              await navigator.clipboard.writeText(body);
              setMsg({ info: "메시지를 복사했습니다. 카톡에 붙여넣어 보내세요." });
            }}
          >
            메시지 복사
          </button>
        )}
        <button
          className="btn-outline"
          disabled={pending || !canSend}
          onClick={() =>
            start(async () => {
              if (!confirm("거래처와 솔라피 내역을 확인하셨나요? 중복 발주가 될 수 있습니다.")) return;
              const r = await resendOrder(orderId, previous);
              setMsg("error" in r ? { error: r.error } : { info: "솔라피에 발송을 요청했습니다." });
              router.refresh();
            })
          }
        >
          카톡 발송 요청
        </button>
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
      </div>
    </section>
  );
}

export function ReceiveForm({ orderId, lines }: { orderId: string; lines: OrderLine[] }) {
  const router = useRouter();
  const [rows, setRows] = useState(() =>
    Object.fromEntries(lines.map((l) => [l.id, { quantity: String(l.quantity), expiry_date: "", lot_no: "" }])),
  );
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  const set = (id: string, patch: Partial<(typeof rows)[string]>) => setRows({ ...rows, [id]: { ...rows[id], ...patch } });

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="card-title mb-0">입고 처리</h2>
        <p className="text-sm text-brand-500">물건을 받으면 실제 받은 수량과 유효기간을 입력하세요. 재고에 바로 반영됩니다.</p>
      </div>
      <div className="space-y-2">
        {lines.map((l) => (
          <div key={l.id} className="grid grid-cols-2 gap-2 border-b border-brand-100 pb-2 sm:grid-cols-[2fr_1fr_1.3fr_1fr]">
            <div className="col-span-2 text-sm sm:col-span-1 sm:self-center">
              {l.items.name} <span className="text-brand-500">{l.items.spec}</span>
              <div className="text-xs text-brand-500">
                발주 {l.quantity}
                {l.items.unit}
              </div>
            </div>
            <input
              type="number"
              min={0}
              inputMode="numeric"
              className="input text-right"
              value={rows[l.id].quantity}
              onChange={(e) => set(l.id, { quantity: e.target.value })}
              aria-label="입고 수량"
            />
            <input
              type="date"
              className="input"
              value={rows[l.id].expiry_date}
              onChange={(e) => set(l.id, { expiry_date: e.target.value })}
              aria-label="유효기간"
            />
            <input
              className="input"
              placeholder="LOT (선택)"
              value={rows[l.id].lot_no}
              onChange={(e) => set(l.id, { lot_no: e.target.value })}
            />
          </div>
        ))}
      </div>
      <Msg {...msg} />
      <button
        className="btn"
        disabled={pending}
        onClick={() => {
          if (lines.some(l => rows[l.id].quantity === "")) return setMsg({ error: "모든 입고 수량을 입력하세요." });
          if (lines.some(l => Number(rows[l.id].quantity) !== l.quantity) && !confirm("발주와 입고 수량이 다릅니다. 미입고분도 종료됩니다. 계속할까요?")) return;
          const missing = lines.some((l) => Number(rows[l.id].quantity) > 0 && !rows[l.id].expiry_date);
          if (missing && !confirm("유효기간이 비어 있는 품목이 있습니다. 그대로 입고할까요?")) return;
          start(async () => {
            const r = await receiveOrder(
              orderId,
              lines.map((l) => ({
                line_id: l.id,
                quantity: Number(rows[l.id].quantity || 0),
                expiry_date: rows[l.id].expiry_date || null,
                lot_no: rows[l.id].lot_no.trim() || null,
              })),
            );
            if ("error" in r) setMsg({ error: r.error });
            router.refresh();
          });
        }}
      >
        입고 완료
      </button>
    </section>
  );
}
