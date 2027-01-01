import type { RecognizeResult } from "@/lib/receipt-types";
import { claudeProvider } from "./claude";
import { sampleProvider } from "./sample";
import type { RecognizeImage, RecognizeInfo, RecognizeProvider } from "./types";

/** RECOGNIZE_PROVIDER 환경변수로 고른다. 비워 두면 claude. */
const PROVIDERS: Record<string, RecognizeProvider> = {
  claude: claudeProvider,
  sample: sampleProvider,
};

/**
 * 사용할 제공자. 설정이 없으면 운영에서는 null(직접 입력),
 * 개발에서는 합성 샘플을 쓴다.
 */
export function selectProvider(): RecognizeProvider | null {
  const name = process.env.RECOGNIZE_PROVIDER || "claude";
  const chosen = Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : null;
  if (chosen?.configured()) return chosen;
  return sampleProvider.configured() ? sampleProvider : null;
}

export function recognizeInfo(): RecognizeInfo {
  const provider = selectProvider();
  return provider
    ? { configured: true, sample: provider.sample, disclosure: provider.disclosure }
    : { configured: false };
}

/** 파일 앞부분으로 실제 이미지 형식을 확인한다. 지원하지 않으면 null. */
export function sniffImage(bytes: Uint8Array): RecognizeImage["mediaType"] | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function recognizeImage(image: RecognizeImage, signal?: AbortSignal): Promise<RecognizeResult> {
  const provider = selectProvider();
  if (!provider) return { status: "unconfigured" };
  const result = await provider.recognize(image, signal);
  return result.ok
    ? { status: "ok", document: result.document, provider: provider.id, sample: provider.sample }
    : { status: "failed", error: result.error };
}
