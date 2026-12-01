"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  Copy,
  Download,
  Flame,
  Home,
  Loader2,
  RefreshCw,
  Share2,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { Dialog } from "@/components/ui/dialog";
import {
  errorMessage,
  fetchCurrentWeeklyReport,
  fetchWeeklyReports,
  generateWeeklyReport,
  updateWeeklyReportHome,
  type WeeklyDigestOut,
} from "@/lib/api";
import {
  buildWeeklyShareText,
  renderWeeklyPosterDataUrl,
  type WeeklyPosterTheme,
} from "@/lib/weekly-poster";
import { exportDataUrlImage } from "@/lib/export-service";
import { cn } from "@/lib/utils";

type WeekTab = "last" | "this" | string;

/** 处理薄弱点statusmeta。 */
function weaknessStatusMeta(status: string): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case "mastered":
      return {
        label: "已攻克",
        badgeClass: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
      };
    case "improved":
      return {
        label: "风险下降",
        badgeClass: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
      };
    case "emerging":
      return {
        label: "新冒头",
        badgeClass: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
      };
    default:
      return {
        label: "持续关注",
        badgeClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
      };
  }
}

/** UI 组件：渲染deltachip界面与交互。 */
function DeltaChip({ value, unit = "" }: { value: number; unit?: string }) {
  if (value === 0) {
    return (
      <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
        持平前周
      </span>
    );
  }
  const positive = value > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums",
        positive
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : "bg-amber-500/12 text-amber-700 dark:text-amber-300",
      )}
    >
      {positive ? (
        <TrendingUp className="h-3 w-3" />
      ) : (
        <TrendingDown className="h-3 w-3" />
      )}
      <span>
        {positive ? "+" : ""}
        {value}
        {unit}
      </span>
    </span>
  );
}

/** 页面组件：渲染每周学习周报学习报告视图并管理页面交互状态。 */
export default function WeeklyReportPage() {
  const [activeTab, setActiveTab] = useState<WeekTab>("last");
  const autoFallbackCheckedRef = useRef(false);
  const [digest, setDigest] = useState<WeeklyDigestOut | null>(null);
  const [history, setHistory] = useState<WeeklyDigestOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Poster share modal
  const [posterOpen, setPosterOpen] = useState(false);
  const [posterTheme, setPosterTheme] = useState<WeeklyPosterTheme>("aurora");
  const [posterDataUrl, setPosterDataUrl] = useState<string>("");

  // Floating auto-dismiss toast
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadDigest = useCallback(async (tab: WeekTab, forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      let current: WeeklyDigestOut;
      if (tab === "last" || tab === "this") {
        current = await fetchCurrentWeeklyReport(tab, { refresh: forceRefresh });
        // 首周新用户「上周」为空时自动切到「本周」，直接看到刚产生的学习进展
        if (
          tab === "last" &&
          !forceRefresh &&
          !autoFallbackCheckedRef.current &&
          !current.hasActivity
        ) {
          autoFallbackCheckedRef.current = true;
          const thisWeek = await fetchCurrentWeeklyReport("this", { refresh: false }).catch(
            () => null,
          );
          if (thisWeek && thisWeek.hasActivity) {
            setActiveTab("this");
            setDigest(thisWeek);
            const list = await fetchWeeklyReports().catch(() => []);
            if (Array.isArray(list) && list.length > 0) setHistory(list);
            return;
          }
        }
      } else {
        current = await generateWeeklyReport({ weekStart: tab });
      }
      setDigest(current);
      const list = await fetchWeeklyReports().catch(() => []);
      if (Array.isArray(list) && list.length > 0) {
        setHistory(list);
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDigest(activeTab, false);
  }, [activeTab, loadDigest]);

  // Regenerate share poster preview whenever modal opens or theme/digest updates
  useEffect(() => {
    if (!posterOpen || !digest) return;
    const url = renderWeeklyPosterDataUrl(digest, posterTheme);
    setPosterDataUrl(url);
  }, [posterOpen, posterTheme, digest]);

  const historicalExtraWeeks = useMemo(() => {
    if (!digest) return [];
    return history.filter((item) => item.weekStart !== digest.weekStart).slice(0, 4);
  }, [digest, history]);

  const maxDailyRecMin = useMemo(() => {
    if (!digest?.dailyBreakdown?.length) return 30;
    return Math.max(30, ...digest.dailyBreakdown.map((d) => d.recordingMinutes));
  }, [digest]);

  /** 切换当前学习周报是否在首页置顶卡片中展示。 */
  async function handleTogglePinToHome() {
    if (!digest || pinning) return;
    setPinning(true);
    setError(null);
    try {
      const nextPin = !digest.showOnHome;
      const updated = await updateWeeklyReportHome(digest.id, {
        pinnedToHome: nextPin,
        dismissedOnHome: !nextPin,
      });
      setDigest(updated);
      showToast(nextPin ? "已推送到首页顶部展示" : "已从首页隐藏该周报卡");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setPinning(false);
    }
  }

  /** 将当前学习周报渲染为高清 Canvas 长图并导出保存。 */
  async function handleDownloadPoster() {
    if (!posterDataUrl || !digest) return;
    const outcome = await exportDataUrlImage(
      posterDataUrl,
      `ScholarPulse-周报-${digest.weekStart}.png`,
      `智脉学习周报 ${digest.weekStart}`,
    );
    if (outcome.status === "error") {
      setError(outcome.message);
    } else if (outcome.status === "shared") {
      showToast("已调起系统分享保存高清周报图");
    } else if (outcome.status === "web") {
      showToast("高清分享图 PNG 已开始下载");
    }
  }

  /** 复制当前学习周报的纯文本总结摘要到剪贴板。 */
  async function handleCopySummary() {
    if (!digest) return;
    const text = buildWeeklyShareText(digest);
    try {
      await navigator.clipboard.writeText(text);
      showToast("文字战报已复制到剪贴板");
    } catch {
      showToast("当前环境不支持自动复制，请长按保存分享图");
    }
  }

  const reviewRows = useMemo(() => {
    if (!digest) return [];
    const pct = (done: number, total: number) =>
      total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    return [
      {
        label: "SM-2 闪卡巩固",
        done: digest.reviewedFlashcards,
        total: digest.dueFlashcardsTotal,
        pct: pct(digest.reviewedFlashcards, digest.dueFlashcardsTotal),
        barClass: "bg-violet-500",
        href: "/review",
      },
      {
        label: "「学会了吗」独立检验",
        done: digest.masteryChecksPassed,
        total: digest.masteryChecksTotal,
        pct: pct(digest.masteryChecksPassed, digest.masteryChecksTotal),
        barClass: "bg-primary dark:bg-blue-500",
        href: "/sprint",
      },
      {
        label: "随堂作业结清",
        done: digest.homeworkCompleted,
        total: digest.homeworkTotal,
        pct: pct(digest.homeworkCompleted, digest.homeworkTotal),
        barClass: "bg-emerald-500",
        href: "/homework",
      },
    ];
  }, [digest]);

  return (
    <AppShell
      active="analytics"
      title="每周学习周报"
      mobileBack={{ href: "/tools", label: "工具" }}
    >
      <div className="page-focus space-y-4 pb-10" data-testid="weekly-report-page">
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />

        {/* 1. 周次切换条 + 刷新 */}
        <div className="flex items-center justify-between gap-2">
          <ScrollFadeStrip testId="weekly-tab-strip" className="min-w-0 flex-1" fadeRightPx={34}>
            <button
              type="button"
              data-testid="weekly-tab-last"
              onClick={() => setActiveTab("last")}
              className={cn(
                "pressable min-h-[34px] shrink-0 rounded-full px-3.5 text-[12.5px] font-medium transition",
                activeTab === "last"
                  ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                  : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
              )}
            >
              上周周报
            </button>
            <button
              type="button"
              data-testid="weekly-tab-this"
              onClick={() => setActiveTab("this")}
              className={cn(
                "pressable min-h-[34px] shrink-0 rounded-full px-3.5 text-[12.5px] font-medium transition",
                activeTab === "this"
                  ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                  : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
              )}
            >
              本周实时
            </button>
            {historicalExtraWeeks.map((item) => (
              <button
                key={item.weekStart}
                type="button"
                onClick={() => setActiveTab(item.weekStart)}
                className={cn(
                  "pressable min-h-[34px] shrink-0 rounded-full px-3.5 text-[12.5px] font-medium transition",
                  activeTab === item.weekStart
                    ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                    : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
                )}
              >
                {item.dateRangeLabel || item.weekStart}
              </button>
            ))}
          </ScrollFadeStrip>

          <button
            type="button"
            data-testid="weekly-refresh-btn"
            aria-label="重新统计周报"
            disabled={refreshing || loading}
            onClick={() => void loadDigest(activeTab, true)}
            className="pressable inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-stroke/70 bg-surface text-fg-muted hover:text-primary disabled:opacity-50 dark:border-white/10"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          </button>
        </div>

        {loading && !digest ? (
          <div className="liquid-glass-card flex items-center justify-center gap-2.5 py-16 text-[13px] text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>正在汇总上周录课、复习与薄弱点变化…</span>
          </div>
        ) : digest ? (
          <div className="space-y-4">
            {/* 2. 周报核心总览 Hero 卡 */}
            <section
              data-testid="weekly-hero-card"
              className="rounded-[22px] border border-primary/18 bg-gradient-to-br from-primary/10 via-surface to-surface p-4 shadow-[var(--sp-shadow-card)] dark:border-primary/28 dark:from-primary/18 dark:via-surface dark:to-surface sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 text-[11px] font-semibold text-primary dark:bg-primary/18">
                  <CalendarRange className="h-3 w-3" />
                  <span>{activeTab === "this" ? "本周实时预览" : "每周一自动生成"}</span>
                </span>
                <span className="font-mono text-[11.5px] font-medium text-fg-muted">
                  {digest.dateRangeLabel}
                </span>
              </div>

              <h2 className="mt-2.5 text-[18px] font-bold tracking-tight text-fg">
                {digest.title}
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
                {digest.headline}
              </p>

              {/* 3 核心指标卡（录课时长 / 复习完成率 / 薄弱点攻克） */}
              <div className="mt-4 grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-surface/95 px-2.5 py-3 text-center ring-1 ring-stroke/60 dark:bg-surface-muted/85 dark:ring-white/10">
                  <div className="flex items-baseline justify-center gap-0.5">
                    <span
                      data-testid="weekly-recording-minutes"
                      className="text-[20px] font-bold tabular-nums text-primary"
                    >
                      {digest.recordingMinutes}
                    </span>
                    <span className="text-[11px] text-fg-muted">分</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-fg-muted">录课时长</div>
                  <div className="mt-1.5 flex justify-center">
                    <DeltaChip value={digest.recordingDeltaMinutes} unit="m" />
                  </div>
                </div>

                <div className="rounded-2xl bg-surface/95 px-2.5 py-3 text-center ring-1 ring-stroke/60 dark:bg-surface-muted/85 dark:ring-white/10">
                  <div className="flex items-baseline justify-center gap-0.5">
                    <span
                      data-testid="weekly-review-rate"
                      className="text-[20px] font-bold tabular-nums text-violet-600 dark:text-violet-400"
                    >
                      {digest.reviewCompletionRate}
                    </span>
                    <span className="text-[11px] text-fg-muted">%</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-fg-muted">复习完成率</div>
                  <div className="mt-1.5 flex justify-center">
                    <DeltaChip value={digest.reviewCompletionDelta} unit="%" />
                  </div>
                </div>

                <div className="rounded-2xl bg-surface/95 px-2.5 py-3 text-center ring-1 ring-stroke/60 dark:bg-surface-muted/85 dark:ring-white/10">
                  <div className="flex items-baseline justify-center gap-0.5">
                    <span
                      data-testid="weekly-mastered-count"
                      className="text-[20px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400"
                    >
                      {digest.weaknessChanges.masteredCount}
                    </span>
                    <span className="text-[11px] text-fg-muted">个</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-fg-muted">攻克薄弱点</div>
                  <div className="mt-1.5 flex justify-center">
                    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
                      活跃 {digest.studyActiveDays}/7 天
                    </span>
                  </div>
                </div>
              </div>

              {/* 底部双主操作：生成分享图 + 发到首页 */}
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  data-testid="weekly-share-poster-btn"
                  onClick={() => setPosterOpen(true)}
                  className="liquid-glass-primary pressable inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-2xl px-4 text-[13px] font-semibold"
                >
                  <Share2 className="h-4 w-4" />
                  <span>生成分享图</span>
                </button>
                <button
                  type="button"
                  data-testid="weekly-pin-home-btn"
                  disabled={pinning}
                  onClick={() => void handleTogglePinToHome()}
                  className={cn(
                    "pressable inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-2xl px-3.5 text-[12.5px] font-semibold transition disabled:opacity-50",
                    digest.showOnHome
                      ? "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300"
                      : "border border-stroke/80 bg-surface text-fg hover:bg-surface-muted dark:border-white/12",
                  )}
                >
                  <Home className="h-4 w-4" />
                  <span>{digest.showOnHome ? "已发到首页" : "发到首页"}</span>
                </button>
              </div>
            </section>

            {/* 3. 7 天学习节律柱状图 */}
            <section
              data-testid="weekly-daily-chart"
              className="liquid-glass-card space-y-3 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-fg">每日录课与学习节律</h3>
                  <p className="text-[11.5px] text-fg-muted">
                    共记录 {digest.sessionsCount} 节课堂 · 生成 {digest.notesCreatedCount} 条笔记（已核对 {digest.notesVerifiedCount} 条）
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-7 items-end gap-2 pt-3">
                {digest.dailyBreakdown.map((day) => {
                  const hasRec = day.recordingMinutes > 0;
                  const activityOnly = !hasRec && day.notesCount + day.reviewsCount > 0;
                  const pct = hasRec
                    ? Math.max(18, Math.round((day.recordingMinutes / maxDailyRecMin) * 100))
                    : activityOnly
                      ? Math.max(14, Math.min(34, (day.notesCount + day.reviewsCount) * 4))
                      : 8;
                  return (
                    <div key={day.date} className="flex flex-col items-center">
                      <span className="mb-1 h-4 text-[10px] font-semibold tabular-nums text-fg-muted">
                        {hasRec ? `${day.recordingMinutes}m` : activityOnly ? "复习" : ""}
                      </span>
                      <div className="flex h-24 w-full items-end justify-center rounded-xl bg-surface-muted/55 p-1 dark:bg-white/5">
                        <div
                          className={cn(
                            "w-full rounded-lg transition-all duration-300",
                            hasRec
                              ? "bg-gradient-to-t from-primary to-sky-400 dark:from-blue-600 dark:to-sky-400"
                              : activityOnly
                                ? "bg-violet-500/45 dark:bg-violet-400/45"
                                : "bg-stroke/60 dark:bg-white/12",
                          )}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="mt-1.5 text-[11px] font-medium text-fg-muted">
                        {day.weekdayLabel.replace("周", "")}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4. 复习完成率拆解 */}
            <section
              data-testid="weekly-review-breakdown"
              className="liquid-glass-card space-y-3 p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-fg">复习与巩固拆解</h3>
                <span className="text-[12px] font-semibold tabular-nums text-violet-600 dark:text-violet-400">
                  综合 {digest.reviewCompletionRate}%
                </span>
              </div>
              <div className="space-y-3">
                {reviewRows.map((row) => (
                  <Link
                    key={row.label}
                    href={row.href}
                    className="block rounded-2xl bg-surface-muted/60 p-3 transition hover:bg-surface-muted dark:bg-white/5 dark:hover:bg-white/10"
                  >
                    <div className="flex items-center justify-between text-[12.5px]">
                      <span className="font-medium text-fg">{row.label}</span>
                      <span className="font-mono text-[12px] tabular-nums text-fg-muted">
                        {row.done}/{row.total}（{row.pct}%）
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface dark:bg-white/10">
                      <div
                        className={cn("h-full rounded-full transition-all duration-300", row.barClass)}
                        style={{ width: `${Math.max(row.total > 0 ? 4 : 0, row.pct)}%` }}
                      />
                    </div>
                  </Link>
                ))}
              </div>
            </section>

            {/* 5. 薄弱知识点变化追踪 */}
            <section
              data-testid="weekly-weakness-changes"
              className="liquid-glass-card space-y-3 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-fg">薄弱知识点变化</h3>
                  <p className="text-[11.5px] text-fg-muted">对比前一周错步、疑问与独立掌握检验结果</p>
                </div>
                <Link
                  href="/sprint"
                  className="pressable inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full bg-orange-500/12 px-2.5 text-[11.5px] font-semibold text-orange-600 dark:text-orange-400"
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>去冲刺攻坚</span>
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-emerald-500/10 px-2.5 py-2 text-center">
                  <div className="text-[15px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {digest.weaknessChanges.masteredCount}
                  </div>
                  <div className="text-[11px] text-fg-muted">已攻克</div>
                </div>
                <div className="rounded-xl bg-sky-500/10 px-2.5 py-2 text-center">
                  <div className="text-[15px] font-bold tabular-nums text-sky-700 dark:text-sky-300">
                    {digest.weaknessChanges.improvedCount}
                  </div>
                  <div className="text-[11px] text-fg-muted">风险下降</div>
                </div>
                <div className="rounded-xl bg-rose-500/10 px-2.5 py-2 text-center">
                  <div className="text-[15px] font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {digest.weaknessChanges.emergingCount}
                  </div>
                  <div className="text-[11px] text-fg-muted">新冒头</div>
                </div>
              </div>

              {digest.weaknessChanges.items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stroke/70 px-4 py-6 text-center text-[12.5px] text-fg-muted">
                  本周未产生新的薄弱知识点波动，继续保持复盘节奏。
                </div>
              ) : (
                <div className="space-y-2">
                  {digest.weaknessChanges.items.map((item, idx) => {
                    const meta = weaknessStatusMeta(item.status);
                    return (
                      <div
                        key={`${item.concept}-${idx}`}
                        data-testid={`weekly-weakness-item-${idx}`}
                        className="flex items-start justify-between gap-2.5 rounded-2xl border border-stroke/60 bg-surface/95 px-3.5 py-3 dark:border-white/10"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                                meta.badgeClass,
                              )}
                            >
                              {meta.label}
                            </span>
                            <span className="truncate text-[13px] font-semibold text-fg">
                              {item.concept}
                            </span>
                          </div>
                          <p className="mt-1 text-[11.5px] text-fg-muted">{item.summary}</p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-fg-muted">
                          {item.delta < 0 || item.masteryPassed ? (
                            <ArrowDownRight className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <ArrowUpRight className="h-3 w-3 text-rose-500" />
                          )}
                          {item.prevCount}→{item.currCount}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 6. 课程投入分布 */}
            {digest.courseBreakdown.length > 0 ? (
              <section className="liquid-glass-card space-y-2.5 p-4">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  <h3 className="text-[14.5px] font-semibold text-fg">本周学科投入排行</h3>
                </div>
                <div className="space-y-2">
                  {digest.courseBreakdown.map((c) => (
                    <div
                      key={c.courseId}
                      className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted/60 px-3 py-2.5 dark:bg-white/5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-fg">{c.courseName}</p>
                        <p className="text-[11px] text-fg-muted">
                          {c.sessionsCount} 节课堂 · {c.notesCount} 条笔记
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[13px] font-bold tabular-nums text-primary">
                        {c.recordingMinutes} 分钟
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* 7. 本周高光摘要 */}
            {digest.highlights.length > 0 ? (
              <section className="liquid-glass-card space-y-2 p-4">
                <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-fg">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span>本周学习高光</span>
                </div>
                <ul className="space-y-1.5">
                  {digest.highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-fg-muted">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 高清学习周报分享图弹窗 */}
      <Dialog
        open={posterOpen}
        onClose={() => setPosterOpen(false)}
        placement="bottom"
        testId="weekly-poster-dialog"
        title="生成周报分享图"
        description="高清 3:4 竖版海报，离线本地渲染，支持直接保存图片或复制文字战报"
      >
        <div className="space-y-3.5 pt-3">
          {/* 风格切换 */}
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              data-testid="poster-theme-aurora"
              onClick={() => setPosterTheme("aurora")}
              className={cn(
                "pressable min-h-[34px] rounded-full px-4 text-[12.5px] font-medium transition",
                posterTheme === "aurora"
                  ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                  : "border border-stroke/70 bg-surface text-fg-muted dark:border-white/10",
              )}
            >
              极光深蓝
            </button>
            <button
              type="button"
              data-testid="poster-theme-paper"
              onClick={() => setPosterTheme("paper")}
              className={cn(
                "pressable min-h-[34px] rounded-full px-4 text-[12.5px] font-medium transition",
                posterTheme === "paper"
                  ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                  : "border border-stroke/70 bg-surface text-fg-muted dark:border-white/10",
              )}
            >
              学术浅白
            </button>
          </div>

          {/* 实时 PNG 海报预览 */}
          <div className="mx-auto max-w-[300px] overflow-hidden rounded-[22px] border border-stroke/70 shadow-lg dark:border-white/12">
            {posterDataUrl ? (
              <img
                src={posterDataUrl}
                alt="每周学习周报分享图预览"
                data-testid="weekly-poster-preview-img"
                className="block h-auto w-full"
              />
            ) : (
              <div className="flex aspect-[3/4] items-center justify-center bg-surface-muted text-[12px] text-fg-muted">
                正在渲染高清分享图…
              </div>
            )}
          </div>

          {/* 保存与复制按钮 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="weekly-poster-download-btn"
              disabled={!posterDataUrl}
              onClick={handleDownloadPoster}
              className="liquid-glass-primary pressable inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-2xl px-4 text-[13px] font-semibold disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>保存分享图 PNG</span>
            </button>
            <button
              type="button"
              data-testid="weekly-poster-copy-btn"
              onClick={() => void handleCopySummary()}
              className="pressable inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-stroke/80 bg-surface px-3.5 text-[12.5px] font-medium text-fg hover:bg-surface-muted dark:border-white/12"
            >
              <Copy className="h-4 w-4" />
              <span>复制战报</span>
            </button>
          </div>
        </div>
      </Dialog>

      {/* 底部自动消失轻提示 */}
      {toast ? (
        <div
          role="status"
          data-testid="weekly-toast"
          className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[80] flex justify-center px-4"
        >
          <div className="max-w-[340px] rounded-full bg-slate-900/90 px-4 py-2 text-center text-[12.5px] font-medium text-white shadow-lg backdrop-blur-md dark:bg-slate-100/95 dark:text-slate-900">
            {toast}
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
