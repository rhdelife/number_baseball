import type { Metadata } from "next";
import { Jua } from "next/font/google";
import "./globals.css";

const jua = Jua({
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "4자리 숫자야구 — 사회자용",
  description: "행사/레크레이션용 숫자야구 팀 미션",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body
        className={`${jua.className} min-h-screen bg-gradient-to-br from-slate-800 via-blue-950 to-slate-900 text-slate-200 antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
