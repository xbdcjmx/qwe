/** @type {import('next').NextConfig} */
const apiBase =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_BASE ||
  `http://127.0.0.1:${process.env.SCHOLARPULSE_API_PORT || 8000}`;

/**
 * 打包构建（CAPACITOR_BUILD=1）与 Web 构建的唯一差异（Phase 4 / 4.6.1）：
 * - export 与 rewrites 互斥，打包时不注册代理；
 * - 静态导出要求 images.unoptimized。
 * Web 构建（默认）保持既有 rewrites 与 images 行为不变。
 */
const isCapacitor = process.env.CAPACITOR_BUILD === "1";

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // 关闭代理层 gzip 缓冲，确保 /api/v1/agent/chat/stream SSE 逐字实时推送而非整包攒完再吐出
  compress: false,
  // 本地预览时关闭左下角的 Next.js 开发浮标，避免遮挡移动端悬浮 Dock。
  devIndicators: false,
  experimental: {
    optimizePackageImports: ["lucide-react", "@xyflow/react", "dexie"],
  },
  ...(isCapacitor
    ? {
        output: "export",
        images: { unoptimized: true },
      }
    : {
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination: `${apiBase}/api/:path*`,
            },
            {
              source: "/media/:path*",
              destination: `${apiBase}/media/:path*`,
            },
          ];
        },
      }),
};

export default nextConfig;
