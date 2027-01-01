"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, ImageUp } from "lucide-react";
import type { RecognizedDocument, RecognizeResult } from "@/lib/receipt-types";
import type { RecognizeInfo } from "@/lib/recognize/types";

const ENDPOINT = "/receive/recognize";
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
/** 서버 한도(4MB)와 Vercel 요청 한도(4.5MB)보다 여유 있게 줄인다. */
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
/** [긴 변(px), JPEG 품질]. 앞에서부터 한도에 맞는 첫 결과를 쓴다. */
const STEPS: [number, number][] = [
  [2400, 0.88],
  [2400, 0.75],
  [2000, 0.75],
  [1600, 0.7],
];

type Photo = { blob: Blob; url: string };

/** 사진을 줄여 JPEG로 다시 만든다. 이때 촬영 위치 같은 부가 정보도 빠진다. */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    // <img>는 촬영 방향(EXIF)을 모든 대상 브라우저에서 반영한다.
    const img = new Image();
    img.src = url;
    await img.decode();
    const ctx = canvas.getContext("2d");
    if (!ctx || !img.naturalWidth) throw new Error("decode");
    for (const [edge, quality] of STEPS) {
      const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob?.type === "image/jpeg" && blob.size <= MAX_UPLOAD_BYTES) return blob;
    }
    throw new Error("size");
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0; // iPhone의 캔버스 메모리를 바로 돌려준다
  }
}

/** 로그인이 풀리면 로그인 화면으로 이동 응답이 온다. 사진이 그쪽으로 다시 전송되지 않게 따라가지 않는다. */
async function call<T>(init?: RequestInit): Promise<T> {
  const res = await fetch(ENDPOINT, { ...init, redirect: "manual", cache: "no-store" });
  if (res.type === "opaqueredirect") throw new Error("로그인이 풀렸습니다. 새로고침해 다시 로그인하세요.");
  if (!res.headers.get("content-type")?.includes("application/json")) {
    throw new Error("서버가 응답하지 않습니다. 잠시 후 다시 시도하거나 직접 입력해 주세요.");
  }
  return res.json();
}

const messageOf = (error: unknown) =>
  // fetch 자체의 오류(TypeError 등)는 영문이라 그대로 보여 주지 않는다.
  error instanceof Error && error.constructor === Error
    ? error.message
    : "연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하거나 직접 입력해 주세요.";

export function PhotoCapture({
  onRecognized,
}: {
  onRecognized: (r: { document: RecognizedDocument; provider: string; sample: boolean }) => void;
}) {
  const [info, setInfo] = useState<RecognizeInfo | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [busy, setBusy] = useState<"prepare" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    call<RecognizeInfo>({ signal: controller.signal })
      .then(setInfo)
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  function show(blob: Blob | null) {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = blob && URL.createObjectURL(blob);
    setPhoto(blob && { blob, url: urlRef.current! });
  }

  function cancel() {
    abortRef.current?.abort();
    abortRef.current = null;
    show(null);
    setBusy(null);
    setError(null);
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = ""; // 같은 파일을 다시 고를 수 있게 한다
    if (!file) return;
    setError(null);
    if (file.size > MAX_SOURCE_BYTES) {
      setError("사진 파일이 너무 큽니다. 40MB 이하의 사진을 선택하세요.");
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("prepare");
    try {
      const blob = await shrink(file);
      if (!controller.signal.aborted) show(blob);
    } catch {
      if (!controller.signal.aborted) setError("사진을 열 수 없습니다. JPG나 PNG 사진을 선택하거나 다시 찍어 주세요.");
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  async function send() {
    if (!photo || busy) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("send");
    setError(null);
    try {
      const result = await call<RecognizeResult>({
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: photo.blob,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (result.status === "ok") {
        show(null);
        onRecognized({ document: result.document, provider: result.provider, sample: result.sample });
      } else if (result.status === "unconfigured") {
        show(null);
        setInfo({ configured: false });
      } else {
        setError(result.error);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(messageOf(e));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  if (info && !info.configured) {
    return (
      <p role="status" className="rounded-lg bg-brand-50 px-3 py-3 text-sm text-brand-700">
        사진 인식이 아직 설정되지 않았습니다. 거래명세서를 보고 직접 입력해 주세요.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {info?.configured && info.sample && (
        <p className="rounded-lg bg-low-50 px-3 py-2 text-sm font-medium text-low-800">
          개발용 샘플 모드: 실제 사진을 읽지 않고 가상의 결과를 보여 줍니다.
        </p>
      )}

      {!photo && info && (
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            { label: "사진 찍기", Icon: Camera, capture: "environment" as const },
            { label: "사진 파일 선택", Icon: ImageUp, capture: undefined },
          ].map(({ label, Icon, capture }) => (
            <label
              key={label}
              className={`btn-outline cursor-pointer focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-measure-500 ${busy ? "pointer-events-none opacity-50" : ""}`}
            >
              <Icon size={18} aria-hidden /> {label}
              <input type="file" accept="image/*" capture={capture} className="sr-only" disabled={busy !== null} onChange={choose} />
            </label>
          ))}
        </div>
      )}
      {!info && !error && <p className="text-sm text-brand-600">사진 인식 준비 중...</p>}
      {busy === "prepare" && (
        <p role="status" className="text-sm text-brand-600">
          사진을 줄이는 중...
        </p>
      )}

      {photo && info?.configured && (
        <>
          {/* 기기 안의 임시 사진이라 next/image 최적화 대상이 아님 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="보낼 거래명세서 사진" className="max-h-[60vh] w-full rounded-xl bg-brand-50 object-contain" />
          <div className="rounded-lg bg-brand-50 px-3 py-3 text-sm text-brand-700">
            <p className="mb-1.5 font-semibold text-brand-900">보내기 전에 확인하세요</p>
            <ul className="list-disc space-y-1 pl-5">
              {info.disclosure.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn flex-1" onClick={send} disabled={busy !== null}>
              {busy === "send" ? "읽는 중... (최대 2분)" : info.sample ? "샘플 결과 보기" : "사진 보내고 읽기"}
            </button>
            <button type="button" className="btn-outline" onClick={cancel}>
              취소
            </button>
          </div>
        </>
      )}

      {error && (
        <div role="alert" className="rounded-lg bg-low-100 px-3 py-2 text-sm text-low-700">
          {error}
          {!info && (
            <button
              type="button"
              className="link ml-2"
              onClick={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              다시 시도
            </button>
          )}
        </div>
      )}
    </div>
  );
}
