"use client";

import {
  fetchRemindersFeed,
  type RemindersFeedOut,
  type ScheduledReminderItem,
} from "./api";
import { getAuthSession } from "./auth-session";
import {
  getStudyReminderWidgetPlugin,
  type NativeReminderWidgetStatus,
} from "./native-capabilities";
import { getApiBase } from "./server-connection";

const WEB_TIMER_HORIZON_MS = 6 * 60 * 60 * 1000; // 6 hours in-tab browser fallback
const AUTO_SYNC_INTERVAL_MS = 15 * 60 * 1000;

const webTimers = new Map<string, number>();
let lastFeedCache: RemindersFeedOut | null = null;
let inflightSync: Promise<ReminderSyncResult | null> | null = null;

export interface ReminderSyncResult {
  feed: RemindersFeedOut;
  nativeScheduledCount: number;
  webScheduledCount: number;
  widgetUpdated: boolean;
  widgetCount: number;
  notificationsGranted: boolean;
  exactAlarmAllowed: boolean;
}

/** 清空webtimers。 */
function clearWebTimers() {
  for (const timerId of webTimers.values()) {
    window.clearTimeout(timerId);
  }
  webTimers.clear();
}

/** 调度webfallbacktimers。 */
function scheduleWebFallbackTimers(reminders: ScheduledReminderItem[]): number {
  if (typeof window === "undefined") return 0;
  clearWebTimers();
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return 0;
  }
  const now = Date.now();
  let count = 0;
  for (const item of reminders) {
    const delay = item.triggerAtMs - now;
    if (delay <= 1000 || delay > WEB_TIMER_HORIZON_MS) continue;
    const tid = window.setTimeout(() => {
      try {
        const n = new Notification(item.title, {
          body: item.body,
          tag: item.id,
        });
        n.onclick = () => {
          window.focus();
          if (item.route) window.location.assign(item.route);
        };
      } catch {
        // Ignore browser notification restrictions
      }
      webTimers.delete(item.id);
    }, delay);
    webTimers.set(item.id, tid);
    count += 1;
  }
  return count;
}

/** 获取lastsynced提醒列表feed。 */
export function getLastSyncedRemindersFeed(): RemindersFeedOut | null {
  return lastFeedCache;
}

/** 获取学习提醒原生端status。 */
export async function getReminderNativeStatus(): Promise<NativeReminderWidgetStatus> {
  const plugin = getStudyReminderWidgetPlugin();
  if (plugin) {
    try {
      return await plugin.getStatus();
    } catch {
      // Fallback gracefully
    }
  }
  const webGranted =
    typeof Notification !== "undefined" && Notification.permission === "granted";
  return {
    notificationsGranted: webGranted,
    exactAlarmAllowed: true,
    scheduledCount: webTimers.size,
    widgetCount: 0,
    pinWidgetSupported: false,
  };
}

/** 申请学习提醒notification系统权限。 */
export async function requestReminderNotificationPermission(): Promise<boolean> {
  const plugin = getStudyReminderWidgetPlugin();
  if (plugin) {
    try {
      const res = await plugin.requestNotificationPermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  }
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    const perm = await Notification.requestPermission();
    return perm === "granted";
  } catch {
    return false;
  }
}

/** 同步提醒列表桌面小组件。 */
export async function syncRemindersAndWidget(
  days = 7,
): Promise<ReminderSyncResult | null> {
  if (typeof window === "undefined") return null;
  if (inflightSync) return inflightSync;

  inflightSync = (async () => {
    try {
      const feed = await fetchRemindersFeed(days);
      lastFeedCache = feed;
      const plugin = getStudyReminderWidgetPlugin();

      let nativeScheduledCount = 0;
      let widgetUpdated = false;
      let widgetCount = 0;
      let notificationsGranted =
        typeof Notification !== "undefined" && Notification.permission === "granted";
      let exactAlarmAllowed = true;

      if (plugin) {
        const rawOrigin = getApiBase().replace(/\/$/, "");
        const resolvedOrigin =
          rawOrigin.startsWith("http://") || rawOrigin.startsWith("https://")
            ? rawOrigin
            : typeof window !== "undefined" && window.location.origin.startsWith("http")
              ? window.location.origin
              : "";
        const absoluteApiBase = resolvedOrigin
          ? resolvedOrigin.endsWith("/api/v1") || resolvedOrigin.endsWith("/api")
            ? resolvedOrigin
            : `${resolvedOrigin}/api/v1`
          : "";
        const authToken = getAuthSession()?.token || "";

        const [remRes, widRes] = await Promise.all([
          feed.preferences.enabled
            ? plugin.syncReminders({
                reminders: feed.reminders.map((r) => ({
                  id: r.id,
                  kind: r.kind,
                  title: r.title,
                  body: r.body,
                  triggerAtMs: r.triggerAtMs,
                  route: r.route,
                })),
              })
            : plugin.cancelAllReminders().then(() => ({
                scheduledCount: 0,
                notificationsGranted: true,
                exactAlarmAllowed: true,
              })),
          plugin.updateWidget({
            snapshot: feed.widgetSnapshot,
            apiBaseUrl: absoluteApiBase,
            authToken,
          }),
        ]);

        nativeScheduledCount = remRes?.scheduledCount ?? 0;
        notificationsGranted = Boolean(remRes?.notificationsGranted);
        exactAlarmAllowed = Boolean(remRes?.exactAlarmAllowed);
        widgetUpdated = Boolean(widRes?.updated);
        widgetCount = widRes?.widgetCount ?? 0;
      }

      const webScheduledCount = !plugin && feed.preferences.enabled
        ? scheduleWebFallbackTimers(feed.reminders)
        : 0;
      if (!feed.preferences.enabled) {
        clearWebTimers();
      }

      const result: ReminderSyncResult = {
        feed,
        nativeScheduledCount,
        webScheduledCount,
        widgetUpdated,
        widgetCount,
        notificationsGranted,
        exactAlarmAllowed,
      };
      window.dispatchEvent(new CustomEvent("sp:reminders-synced", { detail: result }));
      return result;
    } catch {
      return null;
    } finally {
      inflightSync = null;
    }
  })();

  return inflightSync;
}

/** 触发测试连通性学习提醒notification。 */
export async function triggerTestReminderNotification(): Promise<{
  ok: boolean;
  message: string;
}> {
  const plugin = getStudyReminderWidgetPlugin();
  if (plugin) {
    try {
      const res = await plugin.sendTestNotification({
        title: "智脉笔记 · 上课与截止提醒已就绪",
        body: "测试通知发送成功！后续将在课前与作业截止前准时提醒，点击直达课堂。",
        route: "/settings/reminders",
      });
      if (res?.posted) {
        return { ok: true, message: "已发送一条系统测试通知，请查看手机通知栏。" };
      }
      return {
        ok: false,
        message: "通知权限未开启，请先点击「开启通知权限」或前往系统设置允许通知。",
      };
    } catch {
      return { ok: false, message: "发送原生测试通知失败，请检查系统通知权限。" };
    }
  }

  if (typeof Notification === "undefined") {
    return {
      ok: false,
      message: "当前浏览器不支持系统通知，请使用 Android 客户端获得锁屏与后台定时提醒。",
    };
  }
  if (Notification.permission !== "granted") {
    const granted = await requestReminderNotificationPermission();
    if (!granted) {
      return {
        ok: false,
        message: "浏览器通知权限未授予，请在地址栏或系统设置中允许通知。",
      };
    }
  }
  try {
    new Notification("智脉笔记 · 提醒测试成功", {
      body: "课前、作业截止与每日闪卡复习提醒已就绪！",
    });
    return { ok: true, message: "已推送一条浏览器测试通知。" };
  } catch {
    return { ok: false, message: "浏览器阻止了通知弹出，请检查系统免打扰设置。" };
  }
}

/** 申请置顶android桌面小组件。 */
export async function requestPinAndroidWidget(): Promise<{
  supported: boolean;
  requested: boolean;
  message: string;
}> {
  const plugin = getStudyReminderWidgetPlugin();
  if (!plugin) {
    return {
      supported: false,
      requested: false,
      message:
        "桌面小组件需在 Android 客户端中使用：安装 App 后可一键添加到桌面，或在手机桌面长按 → 添加小组件 → 选择「智脉学习脉搏」。",
    };
  }
  try {
    await syncRemindersAndWidget();
    const res = await plugin.requestPinWidget();
    if (res?.requested) {
      return {
        supported: true,
        requested: true,
        message: "已唤起系统弹窗，请在确认框中点击「添加」将智脉学习脉搏放到手机桌面。",
      };
    }
    return {
      supported: Boolean(res?.supported),
      requested: false,
      message:
        "当前手机桌面启动器暂不支持一键弹窗添加，请返回桌面长按空白处 → 小组件 → 找到「智脉学习脉搏」拖到桌面。",
    };
  } catch {
    return {
      supported: false,
      requested: false,
      message: "唤起系统小组件失败，请手动在手机桌面长按 → 添加小组件 → 选择「智脉学习脉搏」。",
    };
  }
}

/** 注册安装study提醒列表auto同步。 */
export function installStudyRemindersAutoSync(): () => void {
  if (typeof window === "undefined") return () => {};

  // Slight startup delay so first paint stays snappy
  const bootTimer = window.setTimeout(() => {
    void syncRemindersAndWidget();
  }, 1600);

  const onForeground = () => {
    if (document.visibilityState === "visible") {
      void syncRemindersAndWidget();
    }
  };
  const onAppActive = (ev: Event) => {
    if ((ev as CustomEvent).detail?.isActive !== false) {
      void syncRemindersAndWidget();
    }
  };

  const intervalId = window.setInterval(() => {
    if (document.visibilityState === "visible") {
      void syncRemindersAndWidget();
    }
  }, AUTO_SYNC_INTERVAL_MS);

  document.addEventListener("visibilitychange", onForeground);
  window.addEventListener("scholarpulse:app-active", onAppActive);

  return () => {
    window.clearTimeout(bootTimer);
    window.clearInterval(intervalId);
    document.removeEventListener("visibilitychange", onForeground);
    window.removeEventListener("scholarpulse:app-active", onAppActive);
    clearWebTimers();
  };
}
