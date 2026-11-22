import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "아이솔",
  description: "미용병원 의료기기 재고·발주 관리",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body className="antialiased">{children}</body>
    </html>
  );
}
