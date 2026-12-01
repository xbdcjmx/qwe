import type { Metadata, Viewport } from "next";

import { AppProviders } from "@/providers/app-providers";
import "./globals.css";

const themeScript = `(() => {
  try {
    const stored = localStorage.getItem("scholarpulse-theme") || "system";
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = stored === "system" ? (prefersDark ? "dark" : "light") : stored;
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themeMode = stored;
    const themeColor = resolved === "dark" ? "#0B0F1A" : "#F4F6FB";
    let meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", themeColor);
  } catch (error) {}
})();`;

export const metadata: Metadata = {
  title: "智脉笔记 · 可验证的 AI 学习引擎",
  description:
    "面向课堂与自习的多模态时空可验证学习引擎：语音、板书、PPT 与手写推导对齐成可追溯的证据链。",
  applicationName: "智脉笔记",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png", sizes: "512x512" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    shortcut: ["/favicon.ico"],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F4F6FB" },
    { media: "(prefers-color-scheme: dark)", color: "#0B0F1A" },
  ],
};

/** UI 组件：渲染rootlayout界面与交互。 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen bg-canvas text-fg antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}