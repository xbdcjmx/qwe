import { Capacitor, registerPlugin } from "@capacitor/core";
import type { UserAgentMode } from "./types";

export type NativePermissionState = "granted" | "denied" | "prompt" | "limited";
export type NativePermissionScope =
  | "microphone"
  | "camera"
  | "photos"
  | "audioFiles"
  | "notifications";

export interface NativePermissionSnapshot {
  platform: string;
  sdkInt?: number;
  microphone: NativePermissionState;
  camera: NativePermissionState;
  photos: NativePermissionState;
  audioFiles: NativePermissionState;
  notifications: NativePermissionState;
}

interface PortalBrowserPlugin {
  open(options: {
    url: string;
    userAgentMode?: UserAgentMode;
    customUserAgent?: string;
    title?: string;
  }): Promise<void>;
  collectFromPortal(options: {
    url: string;
    userAgentMode?: UserAgentMode;
    customUserAgent?: string;
    title?: string;
    systemType?: string;
  }): Promise<{ payload?: string }>;
  checkDevicePermissions?: () => Promise<NativePermissionSnapshot>;
  requestDevicePermissions?: (options: {
    scopes?: NativePermissionScope[];
  }) => Promise<NativePermissionSnapshot>;
  openAppSettings?: () => Promise<{ opened?: boolean }>;
}

const PortalBrowser = registerPlugin<PortalBrowserPlugin>("PortalBrowser");

/** 判断是否包含原生端教务门户browser。 */
export function hasNativePortalBrowser(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/** 检查原生端device系统权限。 */
export async function checkNativeDevicePermissions(): Promise<NativePermissionSnapshot | null> {
  if (!hasNativePortalBrowser()) return null;
  try {
    if (typeof PortalBrowser.checkDevicePermissions !== "function") return null;
    return await PortalBrowser.checkDevicePermissions();
  } catch {
    return null;
  }
}

/** 申请原生端device系统权限。 */
export async function requestNativeDevicePermissions(
  scopes?: NativePermissionScope[],
): Promise<NativePermissionSnapshot | null> {
  if (!hasNativePortalBrowser()) return null;
  try {
    if (typeof PortalBrowser.requestDevicePermissions !== "function") return null;
    return await PortalBrowser.requestDevicePermissions({ scopes });
  } catch {
    return null;
  }
}

/** 打开原生端app设置。 */
export async function openNativeAppSettings(): Promise<boolean> {
  if (!hasNativePortalBrowser()) return false;
  try {
    if (typeof PortalBrowser.openAppSettings !== "function") return false;
    await PortalBrowser.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

/** 打开appbrowser。 */
export async function openInAppBrowser(
  url: string,
  options?: { userAgentMode?: UserAgentMode; customUserAgent?: string; title?: string },
): Promise<boolean> {
  if (!hasNativePortalBrowser()) return false;
  await PortalBrowser.open({
    url,
    userAgentMode: options?.userAgentMode ?? "desktop",
    customUserAgent: options?.customUserAgent,
    title: options?.title,
  });
  return true;
}

/** 处理collect原生端教务门户。 */
export async function collectFromNativePortal(
  url: string,
  options?: {
    userAgentMode?: UserAgentMode;
    customUserAgent?: string;
    title?: string;
    systemType?: string;
  },
): Promise<string | null> {
  if (!hasNativePortalBrowser()) return null;
  const result = await PortalBrowser.collectFromPortal({
    url,
    userAgentMode: options?.userAgentMode ?? "desktop",
    customUserAgent: options?.customUserAgent,
    title: options?.title,
    systemType: options?.systemType,
  });
  return result?.payload?.trim() || null;
}

/** 解析browser地址。 */
export function parseBrowserUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
