import { getContext } from "@/lib/context";
import type { RecognizeResult } from "@/lib/receipt-types";
import { recognizeImage, recognizeInfo, sniffImage } from "@/lib/recognize";

// Claude 인식 제한 시간(100초)보다 길게 둔다.
export const maxDuration = 120;

/** Vercel 함수의 요청 본문 한도(4.5MB)보다 작게 둔다. 화면에서는 3MB 이하로 줄여 보낸다. */
const MAX_BYTES = 4 * 1024 * 1024;

const reply = (body: RecognizeResult, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** 사진을 보내기 전에 보여 줄 안내 (받는 곳, 보관, 설정 여부) */
export async function GET() {
  await getContext();
  return Response.json(recognizeInfo(), { headers: { "Cache-Control": "no-store" } });
}

/** 사진 한 장을 본문 그대로 받아 인식한다. 사진은 저장하거나 기록하지 않는다. */
export async function POST(request: Request) {
  await getContext();
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return reply({ status: "failed", error: "허용되지 않은 요청입니다." }, 403);

  const tooLarge = { status: "failed", error: "사진이 너무 큽니다. 4MB 이하의 사진을 사용하세요." } as const;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return reply(tooLarge, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_BYTES) return reply(tooLarge, 413);

  const mediaType = sniffImage(bytes);
  const declared = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!mediaType || mediaType !== declared) {
    return reply({ status: "failed", error: "JPG, PNG, WEBP 사진만 사용할 수 있습니다." }, 415);
  }
  return reply(await recognizeImage({ bytes, mediaType }, request.signal));
}
