import type { ScannedCode } from "@/lib/receipt-types";

/**
 * 카메라 연속 프레임의 중복을 막는다.
 * 한 번 센 코드는 화면에서 사라졌다고 판단될 때까지 다시 세지 않는다.
 * 사라짐 = 마지막으로 읽힌 뒤 leaveMs가 지나고, 그동안 leaveFrames번 이상 읽히지 않음.
 * (흔들림으로 몇 프레임 놓친 것을 재스캔으로 세지 않기 위함)
 */
export type GateResult = { fire: ScannedCode[]; lateLot: boolean };

type Seen = { code: ScannedCode; first: number; last: number; missed: number; done: boolean; counted: boolean };

const hasDetail = (c: ScannedCode) => Boolean(c.lot_no || c.expiry_date);

export function createScanGate({ leaveMs = 2000, leaveFrames = 5, holdMs = 500 } = {}) {
  const seen = new Map<string, Seen>();

  return {
    frame(codes: ScannedCode[], now: number): GateResult {
      const result: GateResult = { fire: [], lateLot: false };
      const present = new Set(codes.map((c) => c.raw));
      for (const [raw, entry] of seen) {
        if (present.has(raw)) continue;
        entry.missed += 1;
        if (now - entry.last >= leaveMs && entry.missed >= leaveFrames) seen.delete(raw);
      }

      // LOT·유효기간이 든 바코드를 먼저 처리해, 한 포장의 일반 바코드와 겹쳐 세지 않는다.
      for (const code of [...codes].sort((a, b) => Number(hasDetail(b)) - Number(hasDetail(a)))) {
        let entry = seen.get(code.raw);
        if (entry) {
          entry.last = now;
          entry.missed = 0;
        } else {
          entry = { code, first: now, last: now, missed: 0, done: false, counted: false };
          seen.set(code.raw, entry);
        }
        if (entry.done) continue;

        const samePackage = [...seen.values()].find(
          (other) => other.counted && other.code.code === code.code && hasDetail(other.code) !== hasDetail(code),
        );
        if (samePackage) {
          entry.done = true;
          if (hasDetail(code)) result.lateLot = true;
          continue;
        }
        // LOT가 없는 코드는 같은 포장에 GS1 코드가 더 있는지 잠깐 기다린다.
        if (!hasDetail(code) && now - entry.first < holdMs) continue;
        entry.done = true;
        entry.counted = true;
        result.fire.push(code);
      }
      return result;
    },
    reset() {
      seen.clear();
    },
  };
}
