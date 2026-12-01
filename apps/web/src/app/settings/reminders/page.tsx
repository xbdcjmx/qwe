"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  BellOff,
  BellRing,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Clock,
  Loader2,
  Moon,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import {
  errorMessage,
  updateReminderSettings,
  type ReminderPreferencesOut,
  type RemindersFeedOut,
} from "@/lib/api";
import {
  getReminderNativeStatus,
  requestPinAndroidWidget,
  requestReminderNotificationPermission,
  syncRemindersAndWidget,
  triggerTestReminderNotification,
} from "@/lib/study-reminders";
import type { NativeReminderWidgetStatus } from "@/lib/native-capabilities";
import { cn } from "@/lib/utils";

const CLASS_LEAD_OPTIONS = [5, 10, 15, 30] as const;
const HOMEWORK_LEAD_OPTIONS = [2, 6, 12, 24] as const;
const REVIEW_TIME_PRESETS = ["08:30", "12:30", "20:30", "21:30"] as const;

/** 格式化触发时间。 */
function formatTriggerTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return `今天 ${hhmm}`;
  if (isTomorrow) return `明天 ${hhmm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
}

/** UI 组件：渲染切换切换界面与交互。 */
function ToggleSwitch({
  checked,
  disabled,
  label,
  testId,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-primary" : "bg-stroke-strong/70",
      )}
    >
      <span
        className={cn(
          "inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

/** 页面组件：渲染提醒列表and桌面小组件视图并管理页面交互状态。 */
export default function RemindersAndWidgetPage() {
  const [feed, setFeed] = useState<RemindersFeedOut | null>(null);
  const [prefs, setPrefs] = useState<ReminderPreferencesOut | null>(null);
  const [nativeStatus, setNativeStatus] = useState<NativeReminderWidgetStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const tid = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(tid);
  }, [toast]);

  const refreshAll = useCallback(async (showFeedback = false) => {
    setSyncing(true);
    setError(null);
    try {
      const [syncRes, status] = await Promise.all([
        syncRemindersAndWidget(7),
        getReminderNativeStatus(),
      ]);
      if (syncRes) {
        setFeed(syncRes.feed);
        setPrefs(syncRes.feed.preferences);
        setNativeStatus({
          ...status,
          notificationsGranted: syncRes.notificationsGranted || status.notificationsGranted,
          scheduledCount:
            syncRes.nativeScheduledCount || syncRes.webScheduledCount || status.scheduledCount,
          widgetCount: syncRes.widgetCount || status.widgetCount,
        });
        if (showFeedback) {
          const cnt = syncRes.feed.reminders.length;
          setToast(`已同步桌面小组件与未来 7 天共 ${cnt} 条本地提醒。`);
        }
      } else {
        setNativeStatus(status);
      }
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll(false);
  }, [refreshAll]);

  /** 局部更新提醒偏好配置并同步重新排程本地通知与小组件。 */
  async function patchPrefs(patch: Partial<ReminderPreferencesOut>) {
    if (!prefs || saving) return;
    const optimistic = { ...prefs, ...patch };
    setPrefs(optimistic);
    setSaving(true);
    setError(null);
    try {
      const updated = await updateReminderSettings(patch);
      setPrefs(updated);
      const syncRes = await syncRemindersAndWidget(7);
      if (syncRes) {
        setFeed(syncRes.feed);
        setNativeStatus((prev) =>
          prev
            ? {
                ...prev,
                scheduledCount: syncRes.nativeScheduledCount || syncRes.webScheduledCount,
                widgetCount: syncRes.widgetCount || prev.widgetCount,
              }
            : prev,
        );
      }
    } catch (err) {
      setPrefs(prefs);
      setError(errorMessage(err).message);
    } finally {
      setSaving(false);
    }
  }

  /** 请求系统通知权限并立即同步最新课表与复习提醒队列。 */
  async function handleEnablePermission() {
    const granted = await requestReminderNotificationPermission();
    const status = await getReminderNativeStatus();
    setNativeStatus({ ...status, notificationsGranted: granted || status.notificationsGranted });
    if (granted) {
      setToast("通知权限已开启，正在同步未来 7 天提醒…");
      await refreshAll(false);
    } else {
      setToast("未获得系统通知授权，可在手机设置 → 应用通知中手动开启。");
    }
  }

  /** 发送一条即时测试通知以验证当前设备的通知栏送达效果。 */
  async function handleTestNotification() {
    const res = await triggerTestReminderNotification();
    setToast(res.message);
  }

  /** 调用安卓原生插件将智脉课表与待办桌面小组件固定到手机主屏。 */
  async function handlePinWidget() {
    const res = await requestPinAndroidWidget();
    setToast(res.message);
    const status = await getReminderNativeStatus();
    setNativeStatus(status);
  }

  const snap = feed?.widgetSnapshot;
  const reminders = feed?.reminders ?? [];

  return (
    <AppShell
      active="settings"
      title="提醒与桌面小组件"
      mobileBack={{ href: "/settings", label: "我的" }}
      actions={
        <Link
          href="/settings"
          className="liquid-glass-btn hidden min-h-[34px] items-center rounded-full px-3 text-[12px] font-medium text-fg-muted hover:text-fg lg:inline-flex"
        >
          返回我的
        </Link>
      }
    >
      <div
        className="mx-auto max-w-2xl space-y-4 pb-12 pt-1 lg:max-w-3xl"
        data-testid="reminders-settings-page"
      >
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />

        {/* 1. 安卓桌面小组件 4×2 实时可视化预览 + 一键添加到桌面 */}
        <section className="space-y-2.5 rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)] sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Smartphone className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-fg">安卓桌面小组件（4×2）</h2>
                <p className="text-[11.5px] text-fg-subtle">
                  无需打开 App，桌面一眼看下节课、待复习闪卡与待交作业
                </p>
              </div>
            </div>
            {nativeStatus && nativeStatus.widgetCount > 0 ? (
              <span className="shrink-0 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                已放 {nativeStatus.widgetCount} 个
              </span>
            ) : null}
          </div>

          {/* 真实复刻 widget_scholarpulse.xml 的实时小组件预览卡 */}
          <div
            data-testid="widget-live-preview"
            className="rounded-[22px] border border-primary/18 bg-gradient-to-br from-primary/10 via-surface to-surface p-4 shadow-sm dark:border-primary/28 dark:from-primary/18 dark:via-surface dark:to-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11.5px] font-semibold text-fg-muted">
                {snap?.weekLabel || "智脉学习脉搏"}
              </span>
              <span className="shrink-0 rounded-full bg-primary/12 px-2.5 py-0.5 text-[10.5px] font-semibold text-primary dark:bg-primary/18">
                {snap?.countdownLabel || "同步中"}
              </span>
            </div>

            <p className="mt-1.5 truncate text-[15.5px] font-bold text-fg">
              {snap?.headline || "打开智脉笔记同步课表"}
            </p>
            <p className="mt-0.5 truncate text-[12px] text-fg-muted">
              {snap?.subline || "桌面实时查看下节课与待复习闪卡"}
            </p>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <Link
                href="/review"
                className="flex flex-col items-center rounded-[14px] bg-surface py-2 text-center ring-1 ring-stroke/60 transition hover:ring-violet-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[15px] font-bold tabular-nums text-violet-600 dark:text-violet-400">
                  {snap?.dueFlashcardCount ?? 0}
                </span>
                <span className="text-[10.5px] text-fg-muted">待复习</span>
              </Link>
              <Link
                href="/homework"
                className="flex flex-col items-center rounded-[14px] bg-surface py-2 text-center ring-1 ring-stroke/60 transition hover:ring-emerald-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[15px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {snap?.openHomeworkCount ?? 0}
                </span>
                <span className="text-[10.5px] text-fg-muted">待交作业</span>
              </Link>
              <Link
                href="/capture"
                className="flex flex-col items-center rounded-[14px] bg-surface py-2 text-center ring-1 ring-stroke/60 transition hover:ring-amber-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[15px] font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {snap?.pendingReviewCount ?? 0}
                </span>
                <span className="text-[10.5px] text-fg-muted">待核对·录课</span>
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              data-testid="widget-pin-btn"
              onClick={() => void handlePinWidget()}
              className="liquid-glass-primary pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
            >
              <Smartphone className="h-4 w-4" />
              一键添加到手机桌面
            </button>
            <button
              type="button"
              disabled={syncing}
              data-testid="widget-sync-btn"
              onClick={() => void refreshAll(true)}
              className="liquid-glass-btn pressable inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-medium text-fg disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
              立即同步
            </button>
          </div>
        </section>

        {/* 2. 系统通知权限状态 + 总开关 */}
        <section className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)] sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                  prefs?.enabled
                    ? "bg-primary/12 text-primary"
                    : "bg-surface-muted text-fg-subtle",
                )}
              >
                {prefs?.enabled ? <BellRing className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
              </span>
              <div className="min-w-0">
                <p className="text-[14.5px] font-semibold text-fg">开启本地学习提醒</p>
                <p className="text-[11.5px] text-fg-subtle">
                  支持手机锁屏、后台及重启后自动准时触发
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={Boolean(prefs?.enabled)}
              disabled={!prefs || saving}
              label="开启本地学习提醒"
              testId="reminder-master-toggle"
              onChange={(next) => void patchPrefs({ enabled: next })}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-muted/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[12px]">
              {nativeStatus?.notificationsGranted ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-medium text-fg">系统通知已授权</span>
                </>
              ) : (
                <>
                  <Bell className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="font-medium text-amber-700 dark:text-amber-300">
                    尚未授予通知权限
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!nativeStatus?.notificationsGranted ? (
                <button
                  type="button"
                  data-testid="reminder-request-perm-btn"
                  onClick={() => void handleEnablePermission()}
                  className="pressable rounded-full bg-primary/12 px-3 py-1 text-[12px] font-medium text-primary hover:bg-primary/18"
                >
                  开启权限
                </button>
              ) : null}
              <button
                type="button"
                data-testid="reminder-test-btn"
                onClick={() => void handleTestNotification()}
                className="pressable inline-flex items-center gap-1 rounded-full bg-surface px-3 py-1 text-[12px] font-medium text-fg-muted shadow-xs ring-1 ring-stroke/60 hover:text-primary"
              >
                <Send className="h-3 w-3" />
                发送测试
              </button>
            </div>
          </div>
        </section>

        {/* 3. 三类核心提醒精细配置（全胶囊触控，零原生 select） */}
        {loading && !prefs ? (
          <div className="flex items-center justify-center gap-2 rounded-[22px] bg-surface py-10 text-[13px] text-fg-muted shadow-[var(--sp-shadow-card)]">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            正在读取提醒配置...
          </div>
        ) : prefs ? (
          <section
            className={cn(
              "divide-y divide-stroke/50 overflow-hidden rounded-[22px] bg-surface shadow-[var(--sp-shadow-card)] transition-opacity",
              !prefs.enabled && "pointer-events-none opacity-55",
            )}
          >
            {/* 3.1 课前上课提醒 */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400">
                    <CalendarClock className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-fg">课前上课提醒</p>
                    <p className="text-[11.5px] text-fg-subtle">
                      显示教室与节次，点击通知一键开启录课
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={prefs.classReminderEnabled}
                  disabled={saving}
                  label="课前上课提醒"
                  testId="reminder-class-toggle"
                  onChange={(next) => void patchPrefs({ classReminderEnabled: next })}
                />
              </div>

              {prefs.classReminderEnabled ? (
                <div className="flex flex-wrap items-center gap-1.5 pl-10">
                  <span className="mr-1 text-[11.5px] text-fg-subtle">提前</span>
                  {CLASS_LEAD_OPTIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={saving}
                      data-testid={`class-lead-${mins}`}
                      onClick={() => void patchPrefs({ classLeadMinutes: mins })}
                      className={cn(
                        "pressable rounded-full px-3 py-1 text-[12px] font-medium transition",
                        prefs.classLeadMinutes === mins
                          ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                          : "bg-surface-muted text-fg-muted hover:text-fg",
                      )}
                    >
                      {mins} 分钟
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* 3.2 作业截止提醒 */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                    <CheckSquare className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-fg">作业截止提醒</p>
                    <p className="text-[11.5px] text-fg-subtle">
                      提前预警 + 截止前 2 小时最后冲刺提醒（已归档课自动跳过）
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={prefs.homeworkReminderEnabled}
                  disabled={saving}
                  label="作业截止提醒"
                  testId="reminder-homework-toggle"
                  onChange={(next) => void patchPrefs({ homeworkReminderEnabled: next })}
                />
              </div>

              {prefs.homeworkReminderEnabled ? (
                <div className="flex flex-wrap items-center gap-1.5 pl-10">
                  <span className="mr-1 text-[11.5px] text-fg-subtle">提前</span>
                  {HOMEWORK_LEAD_OPTIONS.map((hrs) => (
                    <button
                      key={hrs}
                      type="button"
                      disabled={saving}
                      data-testid={`homework-lead-${hrs}`}
                      onClick={() => void patchPrefs({ homeworkLeadHours: hrs })}
                      className={cn(
                        "pressable rounded-full px-3 py-1 text-[12px] font-medium transition",
                        prefs.homeworkLeadHours === hrs
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-surface-muted text-fg-muted hover:text-fg",
                      )}
                    >
                      {hrs} 小时
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* 3.3 每日到期闪卡复习提醒 */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-fg">每日复习提醒</p>
                    <p className="text-[11.5px] text-fg-subtle">
                      当存在到期复习闪卡时在固定时段提醒刷卡
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={prefs.reviewReminderEnabled}
                  disabled={saving}
                  label="每日复习提醒"
                  testId="reminder-review-toggle"
                  onChange={(next) => void patchPrefs({ reviewReminderEnabled: next })}
                />
              </div>

              {prefs.reviewReminderEnabled ? (
                <div className="flex flex-wrap items-center gap-1.5 pl-10">
                  {REVIEW_TIME_PRESETS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={saving}
                      data-testid={`review-time-${t.replace(":", "")}`}
                      onClick={() => void patchPrefs({ reviewDailyTime: t })}
                      className={cn(
                        "pressable rounded-full px-3 py-1 text-[12px] font-medium tabular-nums transition",
                        prefs.reviewDailyTime === t
                          ? "bg-violet-600 text-white shadow-xs"
                          : "bg-surface-muted text-fg-muted hover:text-fg",
                      )}
                    >
                      {t}
                    </button>
                  ))}
                  <input
                    type="time"
                    aria-label="自定义复习提醒时间"
                    value={prefs.reviewDailyTime}
                    onChange={(e) => {
                      if (e.target.value) void patchPrefs({ reviewDailyTime: e.target.value });
                    }}
                    className="input-base !h-7 !w-auto !rounded-full !px-2.5 !py-0 text-[12px] tabular-nums"
                  />
                </div>
              ) : null}
            </div>

            {/* 3.4 夜间免打扰 */}
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                    <Moon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-fg">夜间免打扰</p>
                    <p className="text-[11.5px] text-fg-subtle">
                      免打扰时段内不推送本地提醒，保证睡眠质量
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={prefs.quietHoursEnabled}
                  disabled={saving}
                  label="夜间免打扰"
                  testId="reminder-quiet-toggle"
                  onChange={(next) => void patchPrefs({ quietHoursEnabled: next })}
                />
              </div>

              {prefs.quietHoursEnabled ? (
                <div className="flex flex-wrap items-center gap-2 pl-10 text-[12px] text-fg-muted">
                  <input
                    type="time"
                    aria-label="免打扰开始时间"
                    value={prefs.quietStart}
                    onChange={(e) => {
                      if (e.target.value) void patchPrefs({ quietStart: e.target.value });
                    }}
                    className="input-base !h-8 !w-auto !rounded-xl !px-2.5 text-[12px] tabular-nums"
                  />
                  <span>至</span>
                  <input
                    type="time"
                    aria-label="免打扰结束时间"
                    value={prefs.quietEnd}
                    onChange={(e) => {
                      if (e.target.value) void patchPrefs({ quietEnd: e.target.value });
                    }}
                    className="input-base !h-8 !w-auto !rounded-xl !px-2.5 text-[12px] tabular-nums"
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* 4. 未来 7 天待触发本地提醒队列 */}
        <section
          data-testid="reminders-upcoming-list"
          className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)] sm:p-5"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[14.5px] font-semibold text-fg">
              未来 7 天待触发提醒
              <span className="ml-1.5 text-[12px] font-normal text-fg-subtle">
                ({reminders.length})
              </span>
            </h3>
            <span className="text-[11.5px] text-fg-subtle">
              自动随课表与作业同步
            </span>
          </div>

          {reminders.length === 0 ? (
            <div className="rounded-2xl bg-surface-muted/55 px-4 py-6 text-center text-[12.5px] text-fg-subtle">
              {prefs?.enabled
                ? "未来 7 天内暂无待触发的上课、截止或到期复习提醒。导入课表或添加作业截止时间后会自动排程。"
                : "提醒总开关已关闭，打开后将自动按课表与作业排程。"}
            </div>
          ) : (
            <div className="divide-y divide-stroke/45">
              {reminders.slice(0, 12).map((item) => {
                const badge =
                  item.kind === "class"
                    ? { text: "上课", cls: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300" }
                    : item.kind === "homework"
                      ? { text: "截止", cls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" }
                      : { text: "复习", cls: "bg-violet-500/12 text-violet-700 dark:text-violet-300" };
                return (
                  <Link
                    key={item.id}
                    href={item.route || "/"}
                    className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0 transition hover:opacity-85"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                            badge.cls,
                          )}
                        >
                          {badge.text}
                        </span>
                        <p className="truncate text-[13.5px] font-medium text-fg">{item.title}</p>
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-fg-subtle">{item.body}</p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium tabular-nums text-fg-muted">
                      <Clock className="h-3 w-3" />
                      {formatTriggerTime(item.triggerAtIso)}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}

          {reminders.length > 0 ? (
            <div className="mt-3 flex items-center gap-1.5 border-t border-stroke/45 pt-2.5 text-[11.5px] text-fg-subtle">
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span>已归档学期的课程、作业与闪卡会自动跳过，不会打扰当前学期。</span>
            </div>
          ) : null}
        </section>

        {/* 底部浮动自动消失轻提示 Toast */}
        {toast ? (
          <div
            role="status"
            data-testid="reminders-toast"
            className="fixed bottom-24 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-2xl bg-slate-900/90 px-4 py-2.5 text-[12.5px] leading-5 text-white shadow-lift backdrop-blur-md lg:bottom-6 dark:bg-slate-800/95"
          >
            <span className="min-w-0 flex-1">{toast}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setToast(null)}
              className="shrink-0 rounded-full p-1 text-white/70 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
