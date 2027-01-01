"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Camera, CameraOff } from "lucide-react";
import { parseBarcode } from "@/lib/barcode";
import { createScanGate } from "@/lib/barcode-gate";
import { loadReader } from "@/lib/barcode-reader";
import type { ScannedCode } from "@/lib/receipt-types";

/** 화면 가운데에서 읽는 범위 (좌우 5%, 위아래 20% 여백). 안내선과 같은 값을 쓴다. */
const MARGIN = { x: 0.05, y: 0.2 };
const MAX_SCAN_WIDTH = 1280;
const SCAN_INTERVAL_MS = 120;
/** 입력칸에 보이는 GS1 구분 기호. 해석할 때 실제 구분자로 바뀐다. */
const GS_SYMBOL = "\u241d";

const TYPED_HINT = "아래 칸에 직접 입력하거나 리더기를 사용하세요.";

type Notice = { tone: "error" | "warn"; text: string };

function cameraError(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return `카메라 사용이 허용되지 않았습니다. 브라우저 설정에서 카메라를 허용하거나, ${TYPED_HINT}`;
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return `카메라를 찾지 못했습니다. ${TYPED_HINT}`;
  if (name === "NotReadableError") return `다른 앱이 카메라를 쓰고 있습니다. 그 앱을 닫고 다시 켜거나, ${TYPED_HINT}`;
  return `카메라를 켜지 못했습니다. 인터넷 연결을 확인하고 다시 켜거나, ${TYPED_HINT}`;
}

export function BarcodeScanner({ onScan }: { onScan: (code: ScannedCode) => void }) {
  const [camera, setCamera] = useState<"off" | "starting" | "on">("off");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [last, setLast] = useState<{ code: ScannedCode; count: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** 켤 때마다 바뀌는 번호. 늦게 끝난 이전 작업을 무시하는 데 쓴다. */
  const sessionRef = useRef(0);
  const onScanRef = useRef(onScan);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  function release() {
    sessionRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  function stopCamera() {
    release();
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera("off");
  }

  useEffect(() => {
    // 화면을 벗어나거나 앱이 뒤로 가면 카메라를 끈다.
    const onHide = () => {
      if (!document.hidden || !streamRef.current) return;
      release();
      setCamera("off");
      setNotice({ tone: "warn", text: "화면을 벗어나 카메라를 껐습니다. 계속하려면 다시 켜세요." });
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      release();
    };
  }, []);

  function emit(code: ScannedCode, warnings: string[] = []) {
    setLast((prev) => ({ code, count: prev?.code.raw === code.raw ? prev.count + 1 : 1 }));
    setNotice(warnings.length ? { tone: "warn", text: warnings.join(" ") } : null);
    navigator.vibrate?.(60);
    onScanRef.current(code);
  }

  async function startCamera() {
    release();
    const session = sessionRef.current;
    const active = () => sessionRef.current === session;
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice({ tone: "error", text: `이 브라우저에서는 카메라를 쓸 수 없습니다. ${TYPED_HINT}` });
      return;
    }
    setCamera("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (!active()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (!active()) return;
        stopCamera();
        setNotice({ tone: "error", text: `카메라 연결이 끊겼습니다. 다시 켜거나, ${TYPED_HINT}` });
      });
      const video = videoRef.current!;
      video.srcObject = stream;
      const [read] = await Promise.all([loadReader(), video.play()]);
      if (!active()) return;
      setCamera("on");
      await scanLoop(video, read, active);
    } catch (error) {
      if (!active()) return;
      stopCamera();
      setNotice({ tone: "error", text: cameraError(error) });
    }
  }

  async function scanLoop(
    video: HTMLVideoElement,
    read: (image: ImageData) => Promise<string[]>,
    active: () => boolean,
  ) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas");
    const gate = createScanGate();

    while (active()) {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth) {
        const sw = video.videoWidth * (1 - MARGIN.x * 2);
        const sh = video.videoHeight * (1 - MARGIN.y * 2);
        const scale = Math.min(1, MAX_SCAN_WIDTH / sw);
        const width = Math.round(sw * scale);
        const height = Math.round(sh * scale);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        ctx.drawImage(video, video.videoWidth * MARGIN.x, video.videoHeight * MARGIN.y, sw, sh, 0, 0, width, height);
        const texts = await read(ctx.getImageData(0, 0, width, height));
        if (!active()) return;

        const codes: ScannedCode[] = [];
        const warnings = new Map<string, string[]>();
        let error: string | null = null;
        for (const text of texts) {
          const parsed = parseBarcode(text);
          if (parsed.ok) {
            codes.push(parsed.code);
            warnings.set(parsed.code.raw, parsed.warnings);
          } else {
            error = parsed.error;
          }
        }
        const result = gate.frame(codes, performance.now());
        for (const code of result.fire) emit(code, warnings.get(code.raw));
        if (result.lateLot) {
          setNotice({
            tone: "warn",
            text: "같은 상품의 LOT·유효기간 바코드를 나중에 읽어 수량에 더하지 않았습니다. 방금 추가한 줄에 LOT와 유효기간을 입력하세요.",
          });
        } else if (error && !codes.length) {
          setNotice({ tone: "error", text: error });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, SCAN_INTERVAL_MS));
    }
  }

  function submitTyped() {
    const input = inputRef.current;
    if (!input || !input.value.trim()) return;
    // 리더기가 한글 입력 상태에서 읽으면 영문 LOT가 한글로 바뀐다.
    if (/[\u3131-\u318e\uac00-\ud7a3]/.test(input.value)) {
      setNotice({ tone: "error", text: "한글이 섞여 있습니다. 한/영 키로 영문 입력으로 바꾼 뒤 다시 스캔하세요." });
      input.select();
      return;
    }
    const parsed = parseBarcode(input.value);
    if (!parsed.ok) {
      setNotice({ tone: "error", text: parsed.error });
      input.select();
      return;
    }
    input.value = "";
    input.focus();
    emit(parsed.code, parsed.warnings);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (event.key === "Enter") {
      event.preventDefault(); // 바깥 입고 폼이 제출되지 않게 한다
      // 한글 조합 중이면 글자가 확정된 뒤 처리한다.
      if (event.nativeEvent.isComposing) setTimeout(submitTyped, 0);
      else submitTyped();
      return;
    }
    // 리더기는 GS1 구분자(GS)를 Ctrl+] 또는 F8로 보낸다.
    if ((event.ctrlKey && (event.code === "BracketRight" || event.key === "]")) || event.key === "F8" || event.key === "\x1d") {
      event.preventDefault();
      input.setRangeText(GS_SYMBOL, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="barcode-input" className="label">
          바코드 번호 (리더기 또는 직접 입력)
        </label>
        <div className="flex gap-2">
          <input
            id="barcode-input"
            ref={inputRef}
            className="input min-w-0 flex-1"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            lang="en"
            enterKeyHint="done"
            onKeyDown={onKeyDown}
            aria-describedby="barcode-help"
          />
          <button type="button" className="btn shrink-0" onClick={submitTyped}>
            추가
          </button>
        </div>
        <p id="barcode-help" className="mt-1.5 text-[13px] text-brand-500">
          리더기는 이 칸을 누른 뒤 스캔하세요. 스캔할 때마다 한 번씩 추가됩니다.
        </p>
      </div>

      <div>
        {camera === "off" ? (
          <button type="button" className="btn-outline w-full" onClick={startCamera}>
            <Camera size={18} aria-hidden /> 카메라로 스캔
          </button>
        ) : (
          <button type="button" className="btn-outline w-full" onClick={stopCamera}>
            <CameraOff size={18} aria-hidden /> {camera === "starting" ? "카메라 켜는 중... 취소" : "카메라 끄기"}
          </button>
        )}
        <div className={camera === "off" ? "hidden" : "relative mt-3 overflow-hidden rounded-xl bg-brand-950"}>
          <video ref={videoRef} className="block h-auto w-full" muted playsInline aria-label="바코드 카메라 화면" />
          <div
            aria-hidden
            className="pointer-events-none absolute rounded-lg border-2 border-white/80"
            style={{ inset: `${MARGIN.y * 100}% ${MARGIN.x * 100}%` }}
          />
        </div>
        {camera === "on" && (
          <p className="mt-1.5 text-[13px] text-brand-500">
            바코드를 네모 안에 맞추세요. 같은 바코드를 계속 비춰도 한 번만 추가됩니다.
          </p>
        )}
      </div>

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={`rounded-lg px-3 py-2 text-sm ${notice.tone === "error" ? "bg-low-100 text-low-700" : "bg-low-50 text-low-800"}`}
        >
          {notice.text}
        </p>
      )}

      {last && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-brand-50 px-3 py-2">
          <div className="min-w-0 text-sm" aria-live="polite">
            <p className="font-medium break-all text-brand-900">
              {last.code.code}
              {last.count > 1 && ` · 연속 ${last.count}번`}
            </p>
            <p className="break-all text-brand-600">
              LOT {last.code.lot_no ?? "없음"} · 유효기간 {last.code.expiry_date ?? "없음"}
            </p>
          </div>
          <button type="button" className="btn-outline shrink-0" onClick={() => emit(last.code)}>
            한 번 더
          </button>
        </div>
      )}
    </div>
  );
}
