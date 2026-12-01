"use client";

import type { PluginListenerHandle } from "@capacitor/core";
import { getAuthSession } from "./auth-session";
import {
  getAppUpdaterPlugin,
  isNativeApp,
  type AppUpdateProgressEvent,
} from "./native-capabilities";
import { getApiBase, readServerOverride, saveServerOverride } from "./server-connection";

/** 当前 Web 资源包版本号（构建热更新包时由 NEXT_PUBLIC_APP_WEB_VERSION 注入）。 */
export const APP_WEB_VERSION = process.env.NEXT_PUBLIC_APP_WEB_VERSION || "1.0.0";

export interface InstalledAppVersionInfo {
  currentVersion: string;
  nativeVersionCode: number;
  nativeVersionName: string;
  isUsingOtaBundle: boolean;
}

export interface AppUpdateCheckResult {
  hasUpdate: boolean;
  needsApkUpgrade: boolean;
  currentVersion: string;
  latestVersion: string;
  minNativeVersionCode: number;
  releaseNotes: string;
  mandatory: boolean;
  bundleUrl: string | null;
  apkDownloadUrl: string | null;
  sha256: string | null;
  sizeBytes: number;
  publishedAt: string | null;
}

/** 获取当前设备实际运行的软件版本信息（优先读取已生效的 OTA 版本号）。 */
export async function getInstalledAppVersionInfo(): Promise<InstalledAppVersionInfo> {
  const plugin = getAppUpdaterPlugin();
  if (plugin) {
    try {
      const info = await plugin.getCurrentInfo();
      return {
        currentVersion: info.isUsingOtaBundle && info.otaVersion ? info.otaVersion : APP_WEB_VERSION,
        nativeVersionCode: Number(info.nativeVersionCode) || 1,
        nativeVersionName: info.nativeVersionName || APP_WEB_VERSION,
        isUsingOtaBundle: Boolean(info.isUsingOtaBundle),
      };
    } catch {
      // 插件不可用时回退内置版本号
    }
  }
  return {
    currentVersion: APP_WEB_VERSION,
    nativeVersionCode: 1,
    nativeVersionName: APP_WEB_VERSION,
    isUsingOtaBundle: false,
  };
}

/** 启动成功后通知原生端解除崩溃自动回滚看门狗。 */
export async function notifyNativeAppReady(): Promise<void> {
  const plugin = getAppUpdaterPlugin();
  if (!plugin) return;
  try {
    await plugin.notifyAppReady();
  } catch {
    // 忽略低版本壳
  }
}

/** 将服务端返回的相对热更新路径解析为可直接下载的完整 HTTP(S) URL。 */
function resolveDownloadUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const override = readServerOverride();
  if (override) {
    try {
      const origin = new URL(override).origin;
      return `${origin}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
    } catch {
      // continue fallback
    }
  }
  const apiBase = getApiBase();
  if (/^https?:\/\//i.test(apiBase)) {
    try {
      const origin = new URL(apiBase).origin;
      return `${origin}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
    } catch {
      // continue fallback
    }
  }
  if (typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol)) {
    return `${window.location.origin}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
  }
  return trimmed;
}

/** 向阿里云后端查询是否存在新版本热更新包。 */
export async function checkForAppUpdate(): Promise<AppUpdateCheckResult> {
  const installed = await getInstalledAppVersionInfo();
  const apiOrigin = getApiBase().replace(/\/$/, "");
  // 原生端尚未配置阿里云/局域网后端地址时，避免请求 capacitor://localhost
  if (isNativeApp() && !/^https?:\/\//i.test(apiOrigin)) {
    return {
      hasUpdate: false,
      needsApkUpgrade: false,
      currentVersion: installed.currentVersion,
      latestVersion: installed.currentVersion,
      minNativeVersionCode: 1,
      releaseNotes: "",
      mandatory: false,
      bundleUrl: null,
      apkDownloadUrl: null,
      sha256: null,
      sizeBytes: 0,
      publishedAt: null,
    };
  }

  const params = new URLSearchParams({
    currentVersion: installed.currentVersion,
    platform: isNativeApp() ? "android" : "web",
    nativeVersionCode: String(installed.nativeVersionCode),
  });
  const apiPrefix = apiOrigin.endsWith("/api/v1") || apiOrigin.endsWith("/api") ? apiOrigin : `${apiOrigin}/api/v1`;
  const url = `${apiPrefix}/app/update/check?${params.toString()}`;
  const controller = new AbortController();
  const timeout = typeof window !== "undefined" ? window.setTimeout(() => controller.abort(), 8000) : null;
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`检查更新失败（HTTP ${res.status}）`);
    }
    const data = (await res.json()) as Partial<AppUpdateCheckResult>;
    return {
      hasUpdate: Boolean(data.hasUpdate),
      needsApkUpgrade: Boolean(data.needsApkUpgrade),
      currentVersion: data.currentVersion || installed.currentVersion,
      latestVersion: data.latestVersion || installed.currentVersion,
      minNativeVersionCode: Number(data.minNativeVersionCode) || 1,
      releaseNotes: String(data.releaseNotes || ""),
      mandatory: Boolean(data.mandatory),
      bundleUrl: resolveDownloadUrl(data.bundleUrl),
      apkDownloadUrl: resolveDownloadUrl(data.apkDownloadUrl),
      sha256: data.sha256 || null,
      sizeBytes: Number(data.sizeBytes) || 0,
      publishedAt: data.publishedAt || null,
    };
  } finally {
    if (timeout !== null) window.clearTimeout(timeout);
  }
}

/** 执行热更新下载、校验与安装，并在完成后自动重启智脉笔记。 */
export async function applyAppUpdate(
  update: AppUpdateCheckResult,
  onProgress?: (ev: AppUpdateProgressEvent) => void,
): Promise<void> {
  if (update.needsApkUpgrade && update.apkDownloadUrl) {
    window.open(update.apkDownloadUrl, "_blank", "noopener,noreferrer");
    return;
  }

  const plugin = getAppUpdaterPlugin();
  if (plugin && update.bundleUrl) {
    // 热更新重启前将当前生效的服务端地址持久化到本机，避免新资源包重启后丢失连接地址
    const currentOrigin = getApiBase();
    if (isNativeApp() && !readServerOverride() && /^https?:\/\//i.test(currentOrigin)) {
      try {
        saveServerOverride(new URL(currentOrigin).origin);
      } catch {
        // 忽略非法 URL
      }
    }
    let listener: PluginListenerHandle | null = null;
    try {
      if (onProgress) {
        listener = await plugin.addListener("updateProgress", onProgress);
      }
      await plugin.downloadAndApply({
        version: update.latestVersion,
        bundleUrl: update.bundleUrl,
        sha256: update.sha256 || "",
        authToken: getAuthSession()?.token || "",
      });
    } finally {
      if (listener) {
        await listener.remove().catch(() => null);
      }
    }
    return;
  }

  // Web / 浏览器模式兜底：直接强刷新拉取最新前端资源
  onProgress?.({
    phase: "restarting",
    progress: 100,
    message: "正在重新加载最新版本…",
  });
  window.setTimeout(() => {
    window.location.reload();
  }, 300);
}

/** 主动触发一次手动检查更新（供设置页按钮调用）。 */
export function dispatchManualUpdateCheck(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("sp:check-app-update"));
}
