"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NativeRecorderSegment {
  sessionId: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  sizeBytes: number;
  /** 仅用于测试或内存回退场景 */
  blob?: Blob;
}

export interface NativeRecorderDoubt {
  sessionId: string;
  atMs: number;
  createdAtMs: number;
  label: string;
}

export interface NativeRecorderStatus {
  active: boolean;
  sessionId: string;
  courseName: string;
  sessionTitle: string;
  offsetMs: number;
  elapsedMs: number;
  startWallMs: number;
  doubtCount: number;
  pendingSegments: NativeRecorderSegment[];
  pendingDoubts: NativeRecorderDoubt[];
  pendingOpenRoute?: string;
  pendingOpenSessionId?: string;
}

export interface BackgroundRecorderPluginInterface {
  start(options: {
    sessionId: string;
    courseName?: string;
    sessionTitle?: string;
    offsetMs?: number;
  }): Promise<{ started: boolean; sessionId: string; notificationsGranted?: boolean }>;
  stop(): Promise<{ stopping?: boolean; alreadyStopped?: boolean }>;
  markDoubt(options?: { label?: string }): Promise<{ marked: boolean }>;
  getStatus(): Promise<NativeRecorderStatus>;
  drainPending(): Promise<{ segments: NativeRecorderSegment[]; doubts: NativeRecorderDoubt[] }>;
  deleteSegmentFile(options: { filePath: string }): Promise<{ deleted: boolean }>;
  consumePendingOpenRoute?(): Promise<{ route?: string; sessionId?: string }>;
  addListener(
    eventName: "recordingTick",
    listenerFunc: (data: { sessionId: string; elapsedMs: number; amplitude: number; doubtCount: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "doubtMarked",
    listenerFunc: (data: { sessionId: string; atMs: number; createdAtMs: number; label: string; doubtCount: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "segmentReady",
    listenerFunc: (data: NativeRecorderSegment) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "recordingStopped",
    listenerFunc: (data: {
      sessionId: string;
      totalDurationMs: number;
      segments: NativeRecorderSegment[];
      doubts: NativeRecorderDoubt[];
      reason: string;
    }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "recordingError",
    listenerFunc: (data: { sessionId: string; message: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "openRouteRequested",
    listenerFunc: (data: { route: string; sessionId: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export type SharedImportKind = "ppt" | "pdf" | "image" | "audio" | "text" | "other";

export interface SharedImportItem {
  id: string;
  filePath?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: SharedImportKind;
  text?: string;
  /** 用于 Web 调试或自动化测试直接注入文件体 */
  blob?: Blob;
}

export interface SharedImportBatch {
  batchId: string | null;
  receivedAtMs?: number;
  subject?: string;
  items: SharedImportItem[];
}

export interface ShareIntentPluginInterface {
  getPendingShare(): Promise<SharedImportBatch>;
  clearPendingShare(options?: { batchId?: string }): Promise<{ cleared: boolean }>;
  readSharedFileBase64(options: { filePath: string }): Promise<{ base64: string; sizeBytes: number }>;
  addListener(
    eventName: "shareReceived",
    listenerFunc: (batch: SharedImportBatch) => void,
  ): Promise<PluginListenerHandle>;
}

export interface NativeReminderPayload {
  id: string;
  kind: "class" | "homework" | "review";
  title: string;
  body: string;
  triggerAtMs: number;
  route: string;
}

export interface NativeWidgetTodaySlot {
  slotId: string;
  courseId?: string | null;
  courseName: string;
  location?: string;
  startTime: string;
  endTime: string;
  startEpochMs: number;
  endEpochMs: number;
}

export interface NativeWidgetSnapshot {
  weekLabel: string;
  dayDate?: string;
  status: string;
  headline: string;
  subline: string;
  countdownLabel: string;
  primaryRoute: string;
  dueFlashcardCount: number;
  openHomeworkCount: number;
  pendingReviewCount: number;
  todayClassCount?: number;
  todaySlots?: NativeWidgetTodaySlot[];
  updatedAt?: string;
}

export interface NativeReminderWidgetStatus {
  notificationsGranted: boolean;
  exactAlarmAllowed: boolean;
  scheduledCount: number;
  widgetCount: number;
  pinWidgetSupported: boolean;
}

export interface StudyReminderWidgetPluginInterface {
  getStatus(): Promise<NativeReminderWidgetStatus>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  syncReminders(options: {
    reminders: NativeReminderPayload[];
  }): Promise<{ scheduledCount: number; notificationsGranted: boolean; exactAlarmAllowed: boolean }>;
  cancelAllReminders(): Promise<{ cancelled: boolean }>;
  sendTestNotification(options?: {
    title?: string;
    body?: string;
    route?: string;
  }): Promise<{ posted: boolean; notificationsGranted: boolean }>;
  updateWidget(options: {
    snapshot: NativeWidgetSnapshot;
    apiBaseUrl?: string;
    authToken?: string;
  }): Promise<{ updated: boolean; widgetCount: number }>;
  requestPinWidget(): Promise<{ supported: boolean; requested: boolean }>;
}

export interface AppUpdaterCurrentInfo {
  otaVersion: string;
  isUsingOtaBundle: boolean;
  activeBundlePath: string;
  nativeVersionCode: number;
  nativeVersionName: string;
}

export interface AppUpdateProgressEvent {
  phase: "downloading" | "verifying" | "extracting" | "restarting";
  progress: number;
  message: string;
}

export interface AppUpdaterPluginInterface {
  getCurrentInfo(): Promise<AppUpdaterCurrentInfo>;
  notifyAppReady(): Promise<{ ready: boolean }>;
  downloadAndApply(options: {
    version: string;
    bundleUrl: string;
    sha256?: string;
    authToken?: string;
  }): Promise<{ applied: boolean; version: string; restarting: boolean }>;
  resetToBuiltIn(): Promise<{ reset: boolean }>;
  addListener(
    eventName: "updateProgress",
    listenerFunc: (data: AppUpdateProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

declare global {
  interface Window {
    __SCHOLARPULSE_NATIVE_RECORDER__?: BackgroundRecorderPluginInterface;
    __SCHOLARPULSE_SHARE_INTENT__?: ShareIntentPluginInterface;
    __SCHOLARPULSE_REMINDER_WIDGET__?: StudyReminderWidgetPluginInterface;
    __SCHOLARPULSE_APP_UPDATER__?: AppUpdaterPluginInterface;
  }
}

const NativeBackgroundRecorder = registerPlugin<BackgroundRecorderPluginInterface>("BackgroundRecorder");
const NativeShareIntent = registerPlugin<ShareIntentPluginInterface>("ShareIntent");
const NativeStudyReminderWidget =
  registerPlugin<StudyReminderWidgetPluginInterface>("StudyReminderWidget");
const NativeAppUpdater = registerPlugin<AppUpdaterPluginInterface>("AppUpdater");

/** 判断当前是否运行在 Capacitor 原生移动应用容器内。 */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** 判断是否包含原生端background全局录音器。 */
export function hasNativeBackgroundRecorder(): boolean {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_NATIVE_RECORDER__) {
    return true;
  }
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/** 获取background全局录音器plugin。 */
export function getBackgroundRecorderPlugin(): BackgroundRecorderPluginInterface | null {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_NATIVE_RECORDER__) {
    return window.__SCHOLARPULSE_NATIVE_RECORDER__;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    return NativeBackgroundRecorder;
  }
  return null;
}

/** 判断是否包含原生端分享导入intent。 */
export function hasNativeShareIntent(): boolean {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_SHARE_INTENT__) {
    return true;
  }
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/** 获取分享导入intentplugin。 */
export function getShareIntentPlugin(): ShareIntentPluginInterface | null {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_SHARE_INTENT__) {
    return window.__SCHOLARPULSE_SHARE_INTENT__;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    return NativeShareIntent;
  }
  return null;
}

/** 判断是否包含原生端study学习提醒桌面小组件。 */
export function hasNativeStudyReminderWidget(): boolean {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_REMINDER_WIDGET__) {
    return true;
  }
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/** 获取study学习提醒桌面小组件plugin。 */
export function getStudyReminderWidgetPlugin(): StudyReminderWidgetPluginInterface | null {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_REMINDER_WIDGET__) {
    return window.__SCHOLARPULSE_REMINDER_WIDGET__;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    return NativeStudyReminderWidget;
  }
  return null;
}

/** 获取原生热更新插件实例（用于下载阿里云更新包并自动重启软件）。 */
export function getAppUpdaterPlugin(): AppUpdaterPluginInterface | null {
  if (typeof window !== "undefined" && window.__SCHOLARPULSE_APP_UPDATER__) {
    return window.__SCHOLARPULSE_APP_UPDATER__;
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    return NativeAppUpdater;
  }
  return null;
}

export const PENDING_AGENT_SHARE_KEY = "scholarpulse:pending-agent-share";

/** 处理base64blob。 */
function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

/**
 * 零拷贝读取 Android 原生缓存文件为标准 Web File 对象（基于 Capacitor.convertFileSrc），
 * 若 WebView 资产拦截失败则自动降级到可选的 Base64 回退读取。
 */
export async function readNativeFileAsFile(options: {
  filePath?: string;
  fileName: string;
  mimeType: string;
  blob?: Blob;
  fallbackBase64?: () => Promise<string | null>;
}): Promise<File> {
  const { filePath, fileName, mimeType, blob, fallbackBase64 } = options;
  if (blob) {
    return blob instanceof File
      ? blob
      : new File([blob], fileName, { type: mimeType || blob.type || "application/octet-stream" });
  }
  if (filePath) {
    try {
      const convertedUrl = Capacitor.convertFileSrc(filePath);
      const response = await fetch(convertedUrl);
      if (response.ok) {
        const fetchedBlob = await response.blob();
        return new File([fetchedBlob], fileName, {
          type: mimeType || fetchedBlob.type || "application/octet-stream",
        });
      }
    } catch {
      /* 继续尝试 Base64 回退 */
    }
    if (fallbackBase64) {
      const b64 = await fallbackBase64();
      if (b64) {
        const decoded = base64ToBlob(b64, mimeType);
        return new File([decoded], fileName, { type: mimeType || "application/octet-stream" });
      }
    }
  }
  throw new Error(`无法读取本地文件：${fileName}`);
}
