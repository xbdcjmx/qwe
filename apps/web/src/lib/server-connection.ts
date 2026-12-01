import { Capacitor } from "@capacitor/core";

const DEFAULT_API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE || "";
const DEFAULT_PUBLIC_WEB_BASE =
  process.env.NEXT_PUBLIC_WEB_BASE_URL || process.env.NEXT_PUBLIC_PUBLIC_WEB_URL || "";
const STORAGE_KEY = "scholarpulse.serverOrigin";

/** 读取serveroverride。 */
export function readServerOverride(): string {
  if (typeof window === "undefined" || !Capacitor.isNativePlatform()) return "";
  try {
    return window.localStorage.getItem(STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

/** 获取后端接口基础地址。 */
export function getApiBase(): string {
  return (readServerOverride() || DEFAULT_API_BASE).replace(/\/$/, "");
}

/**
 * Resolve an externally reachable Web origin for share links (e.g. group meeting minutes).
 * Never emits Android WebView's internal `https://localhost` / `capacitor://localhost` origin.
 */
/** 获取public分享导入基础地址。 */
export function getPublicShareBase(): { origin: string; needsConfig: boolean } {
  const explicitWeb = DEFAULT_PUBLIC_WEB_BASE.trim().replace(/\/$/, "");
  if (explicitWeb) return { origin: explicitWeb, needsConfig: false };

  const apiBase = getApiBase();
  const isNative = Capacitor.isNativePlatform();
  const winOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const isCapacitorLocalhost =
    isNative ||
    /^capacitor:\/\//i.test(winOrigin) ||
    /^https?:\/\/localhost(?::\d+)?$/i.test(winOrigin);

  if (isCapacitorLocalhost) {
    if (apiBase && !/^https?:\/\/(localhost|127\.0\.0\.1)(?::\d+)?$/i.test(apiBase)) {
      try {
        const parsed = new URL(apiBase);
        // When pointing directly at a LAN/cloud API on :8000, derive sibling web origin (:3000) or same host
        const derived = parsed.port === "8000" ? `${parsed.protocol}//${parsed.hostname}:3000` : parsed.origin;
        return { origin: derived, needsConfig: false };
      } catch {
        return { origin: apiBase, needsConfig: false };
      }
    }
    return { origin: "", needsConfig: true };
  }

  return { origin: winOrigin || apiBase || "", needsConfig: false };
}

/** 解析serverorigin。 */
export function parseServerOrigin(input: string): string {
  const url = new URL(input.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash
  ) {
    throw new Error("请输入服务根地址，例如 https://api.example.com。");
  }
  return url.origin;
}

/** 保存serveroverride。 */
export function saveServerOverride(origin: string): void {
  if (origin) window.localStorage.setItem(STORAGE_KEY, origin);
  else window.localStorage.removeItem(STORAGE_KEY);
}
