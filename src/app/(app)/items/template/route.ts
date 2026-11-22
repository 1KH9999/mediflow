import { buildItemTemplate } from "@/lib/excel";

export async function GET() {
  const buf = await buildItemTemplate();
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("아이솔_품목양식.xlsx")}`,
    },
  });
}
