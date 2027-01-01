"use client";

import { useState, useTransition } from "react";
import { SupplierForm, type Supplier } from "./supplier-form";
import { setSupplierActive } from "./actions";
import { isPreferredChannel, PREFERRED_LABEL } from "@/lib/delivery/channels";
import { formatPhone } from "@/lib/format";

export function SupplierList({ suppliers, itemCounts }: { suppliers: Supplier[]; itemCounts: Record<string, number> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState<{ id: string; error: string } | null>(null);

  if (suppliers.length === 0) return <p className="text-sm text-brand-500">등록된 거래처가 없습니다.</p>;

  return (
    <ul className="divide-y divide-brand-100">
      {suppliers.map((s) =>
        editing === s.id ? (
          <li key={s.id} className="py-3">
            <SupplierForm supplier={s} onDone={() => setEditing(null)} />
          </li>
        ) : (
          <li key={s.id} className={`flex flex-wrap items-center justify-between gap-2 py-3 ${s.active ? "" : "opacity-50"}`}>
            <div>
              <div className="font-medium">
                {s.company} {s.rep_name && <span className="font-normal text-brand-500">· {s.rep_name}</span>}
                {!s.active && <span className="ml-2 rounded bg-brand-100 px-1.5 text-xs">비활성</span>}
              </div>
              <div className="text-sm break-all text-brand-500">
                {[formatPhone(s.phone), s.email].filter(Boolean).join(" · ")}
                {isPreferredChannel(s.preferred_channel) && ` · ${PREFERRED_LABEL[s.preferred_channel]}`} · 담당 품목 {itemCounts[s.id] ?? 0}개
                {s.memo && ` · ${s.memo}`}
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn-outline" onClick={() => setEditing(s.id)}>
                수정
              </button>
              <button
                className="btn-outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await setSupplierActive(s.id, !s.active).catch(() => ({ error: "요청하지 못했습니다. 다시 시도해 주세요." }));
                    setFailed(r.error ? { id: s.id, error: r.error } : null);
                  })
                }
              >
                {s.active ? "비활성화" : "활성화"}
              </button>
            </div>
            {failed?.id === s.id && <p role="alert" className="w-full text-sm text-red-600">{failed.error}</p>}
          </li>
        ),
      )}
    </ul>
  );
}
