import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL;

const config: CapacitorConfig = {
  appId: "com.scholarpulse.app",
  appName: "智脉笔记",
  // 与 `CAPACITOR_BUILD=1 next build` 的静态导出目录保持一致（Phase 4 / 4.6.3）
  webDir: "out",
  server: {
    androidScheme: "https",
    ...(serverUrl
      ? {
          url: serverUrl,
          cleartext: serverUrl.startsWith("http://"),
        }
      : {}),
  },
  android: {
    // 本地后端为明文 HTTP（http://10.0.2.2:8000），需显式允许混合内容
    allowMixedContent: true,
  },
};

export default config;