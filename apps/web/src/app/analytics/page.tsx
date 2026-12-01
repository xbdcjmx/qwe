"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  ChevronDown,
  CloudOff,
  Cpu,
  FileBarChart2,
  Flame,
  Gauge,
  Network,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { CourseReport } from "@/components/course-report";
import { ErrorRouting } from "@/components/error-routing";
import { AnalyticsSkeleton } from "@/components/ui/skeleton";
import { WeaknessProfileCard } from "@/components/weakness-profile-card";
import { ApiError, apiFetch, toApiError } from "@/lib/api";
import { filterRealCourses } from "@/lib/course-filters";
import type { Analytics, Course } from "@/lib/types";
import { cn, formatDateTime, percent } from "@/lib/utils";
import { useCoursesQuery } from "@/queries/hooks";

const TASK_LABEL_MAP: Record<string, string> = {
  compile_notes: "课堂笔记编译",
  parse_board: "板书版面识别",
  parse_ppt: "课件页面解析",
  parse_handwriting: "手写公式转写",
  rag_answer: "知识库问答",
  socratic_tutor: "启发式推导",
  agent_chat: "AI 助教对话",
  flashcard_generate: "闪卡提炼",
  courseware_analyze: "课件知识点提炼",
  graph_extract: "知识图谱抽取",
};

/** 处理labeltask。 */
function labelForTask(key: string): string {
  return TASK_LABEL_MAP[key] || key;
}

/** UI 组件：渲染kpi界面与交互。 */
function Kpi({
  label,
  value,
  sub,
  tone = "ink",
  testId,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "ink" | "indigo" | "ember" | "sage";
  testId: string;
}) {
  const toneClass =
    tone === "indigo"
      ? "text-primary"
      : tone === "ember"
        ? "text-warning"
        : tone === "sage"
          ? "text-success"
          : "text-fg";
  return (
    <div className="liquid-glass-card min-w-0 p-3.5 sm:p-4">
      <p data-testid={testId} className={cn("kpi-value", toneClass)}>
        {value}
      </p>
      <p className="kpi-label mt-1.5 truncate">{label}</p>
      <p className="mt-0.5 truncate text-[11px] text-fg-subtle">{sub}</p>
    </div>
  );
}

/** 页面组件：渲染学情统计与各科诊断视图。 */
function AnalyticsContent() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "course" ? "course" : "overview";
  const initialCourseId = searchParams.get("courseId");

  const coursesQuery = useCoursesQuery();
  const courses = useMemo<Course[]>(
    () => filterRealCourses((coursesQuery.data ?? []) as Course[]),
    [coursesQuery.data],
  );
  const [activeTab, setActiveTab] = useState<"overview" | "course">(initialTab);
  const [selectedReportCourseId, setSelectedReportCourseId] = useState<string | null>(initialCourseId);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    if (searchParams.get("tab") === "course") {
      setActiveTab("course");
    }
    const cid = searchParams.get("courseId");
    if (cid) setSelectedReportCourseId(cid);
  }, [searchParams]);

  const load = async () => {
    setLoading(true);
    try {
      const payload = await apiFetch<Analytics>("/analytics");
      setData(payload);
      setError(null);
    } catch (caught) {
      setData(null);
      setError(toApiError(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const hasNotes = Boolean(data && data.notes > 0);
  const hasEdgeSamples = Boolean(data && data.edgeFilter.bytesTotal > 0);
  const maxP95 = Math.max(1, ...(data?.modelLatency.map((item) => item.p95Ms || 0) || [0]));

  return (
    <AppShell
      active="analytics"
      title="学情统计"
      subtitle="学习趋势、薄弱点画像与单门学科诊断"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="analytics-refresh"
            onClick={() => void load()}
            aria-label="刷新学情统计"
            className="liquid-glass-action !min-h-[34px] !rounded-full !px-2.5 !text-[12px]"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>
      }
    >
      {/* 全局概览 | 各科诊断 顶部分段切换 */}
      <div className="liquid-glass-card mb-4 grid grid-cols-2 p-1.5" data-testid="analytics-tab-bar">
        <button
          type="button"
          onClick={() => setActiveTab("overview")}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-[14px] py-2 text-[13.5px] font-medium transition",
            activeTab === "overview"
              ? "liquid-glass-primary"
              : "text-fg-subtle hover:text-fg",
          )}
        >
          <BarChart3 className="h-4 w-4" />
          <span>全局概览</span>
        </button>
        <button
          type="button"
          data-testid="analytics-tab-course"
          onClick={() => setActiveTab("course")}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-[14px] py-2 text-[13.5px] font-medium transition",
            activeTab === "course"
              ? "liquid-glass-primary"
              : "text-fg-subtle hover:text-fg",
          )}
        >
          <FileBarChart2 className="h-4 w-4" />
          <span>各科诊断</span>
        </button>
      </div>

      {activeTab === "course" ? (
        <CourseReport embedded courseId={selectedReportCourseId} />
      ) : (
        <>
          <ErrorRouting error={error} onRetry={() => void load()} />

          {loading && !data ? (
            <AnalyticsSkeleton />
          ) : data ? (
            <div className="min-w-0 space-y-4 pb-6">
          {data.sessions === 0 && data.notes === 0 ? (
            <div className="liquid-glass-card flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-[12.5px] text-fg-muted">
              <span>当前暂无课堂学习数据，开始一次课堂录音或上传课件即可自动生成统计。</span>
              <Link
                href="/capture"
                className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1 rounded-xl px-3.5 text-[12px] font-medium"
              >
                去录第一堂课
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}

          {/* 核心学习指标 6 宫格 */}
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi label="课堂场次" value={String(data.sessions)} sub="累计已记录" testId="kpi-sessions" />
            <Kpi label="结构化笔记" value={String(data.notes)} sub="公式与要点" tone="indigo" testId="kpi-notes" />
            <Kpi
              label="证据链覆盖"
              value={hasNotes ? percent(data.evidenceCoverage) : "—"}
              sub={hasNotes ? `${data.evidenceLinks} 条溯源` : "待积累笔记"}
              tone="sage"
              testId="kpi-evidence-coverage"
            />
            <Kpi
              label="低置信预警率"
              value={data.lowConfidenceRecall === null ? "—" : percent(data.lowConfidenceRecall)}
              sub={data.lowConfidenceRecall === null ? "暂无纠错" : "精准提醒核对"}
              tone="ember"
              testId="kpi-low-confidence-recall"
            />
            <Kpi
              label="审校提升"
              value={
                data.postCorrectionAccuracyDelta === null
                  ? "—"
                  : `+${percent(data.postCorrectionAccuracyDelta)}`
              }
              sub={data.postCorrectionAccuracyDelta === null ? "暂无纠错" : "人工核对增益"}
              tone="indigo"
              testId="kpi-correction-delta"
            />
            <Kpi label="人工审校" value={String(data.corrections)} sub="已修正次数" testId="kpi-corrections" />
          </section>

          {/* 专注计时与番茄钟统计（汇总复习番茄钟专注时长） */}
          {(() => {
            const focus = data.focusSummary;
            const daily = focus?.dailyBreakdown ?? [];
            const maxDayMin = Math.max(1, ...daily.map((d) => d.minutes));
            return (
              <section
                data-testid="analytics-focus-section"
                className="liquid-glass-card min-w-0 space-y-3.5 p-4 sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
                      <Timer className="h-4 w-4" />
                    </span>
                    <div>
                      <h2 className="heading-section">专注计时统计</h2>
                      <p className="text-[11px] text-fg-subtle">
                        复习番茄钟专注时长自动计入，按日与学科追踪
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/review?focus=1"
                    data-testid="analytics-open-focus-link"
                    className="pressable inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/12 px-3 py-1.5 text-[11.5px] font-semibold text-rose-600 hover:bg-rose-500/18 dark:bg-rose-500/20 dark:text-rose-300"
                  >
                    <Timer className="h-3.5 w-3.5" />
                    <span>开番茄钟</span>
                  </Link>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-2xl bg-surface/90 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.05] dark:ring-white/10">
                    <div className="text-[11px] text-fg-subtle">今日专注</div>
                    <div
                      data-testid="analytics-focus-today"
                      className="mt-0.5 text-[18px] font-bold tabular-nums text-rose-600 dark:text-rose-400"
                    >
                      {focus?.todayMinutes ?? 0} 分钟
                    </div>
                    <div className="text-[10.5px] text-fg-subtle">
                      {focus?.todayPomodoros ?? 0} 个完整番茄
                    </div>
                  </div>
                  <div className="rounded-2xl bg-surface/90 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.05] dark:ring-white/10">
                    <div className="text-[11px] text-fg-subtle">近 7 天累计</div>
                    <div
                      data-testid="analytics-focus-week"
                      className="mt-0.5 text-[18px] font-bold tabular-nums text-fg"
                    >
                      {focus?.weekMinutes ?? 0} 分钟
                    </div>
                    <div className="text-[10.5px] text-fg-subtle">
                      {focus?.weekPomodoros ?? 0} 个番茄
                    </div>
                  </div>
                  <div className="rounded-2xl bg-surface/90 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.05] dark:ring-white/10">
                    <div className="text-[11px] text-fg-subtle">历史总专注</div>
                    <div
                      data-testid="analytics-focus-total"
                      className="mt-0.5 text-[18px] font-bold tabular-nums text-primary"
                    >
                      {focus?.totalMinutes ?? 0} 分钟
                    </div>
                    <div className="text-[10.5px] text-fg-subtle">
                      共 {focus?.totalSessions ?? 0} 次专注
                    </div>
                  </div>
                  <div className="rounded-2xl bg-surface/90 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.05] dark:ring-white/10">
                    <div className="text-[11px] text-fg-subtle">连续专注</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[18px] font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      <Flame className="h-4 w-4" />
                      <span>{focus?.streakDays ?? 0} 天</span>
                    </div>
                    <div className="text-[10.5px] text-fg-subtle">保持复习节奏</div>
                  </div>
                </div>

                {daily.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-fg-muted">近 7 天专注时长</div>
                    <div className="flex h-24 items-end gap-2 pt-2">
                      {daily.map((d) => {
                        const hPct =
                          d.minutes > 0 ? Math.max(14, (d.minutes / maxDayMin) * 100) : 5;
                        return (
                          <div
                            key={d.date}
                            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                          >
                            <span className="h-3 font-mono text-[9.5px] tabular-nums text-fg-subtle">
                              {d.minutes > 0 ? `${d.minutes}m` : ""}
                            </span>
                            <div className="flex w-full flex-1 items-end justify-center">
                              <div
                                className={cn(
                                  "w-full max-w-[24px] rounded-t-md transition-all",
                                  d.minutes > 0
                                    ? "bg-rose-500/85 dark:bg-rose-400/85"
                                    : "bg-surface-muted dark:bg-white/10",
                                )}
                                style={{ height: `${hPct}%` }}
                              />
                            </div>
                            <span className="text-[10px] tabular-nums text-fg-subtle">
                              {d.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {(focus?.courseBreakdown?.length ?? 0) > 0 ? (
                  <div className="space-y-2 border-t border-stroke/45 pt-3 dark:border-white/10">
                    <div className="text-[11.5px] font-medium text-fg-muted">按学科专注分布</div>
                    <div className="space-y-1.5">
                      {focus!.courseBreakdown.slice(0, 5).map((item) => (
                        <div key={`${item.courseId || "self"}-${item.courseName}`} className="space-y-1">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="truncate font-medium text-fg">{item.courseName}</span>
                            <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-fg-muted">
                              {item.minutes} 分钟 · {item.sharePct}%
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted dark:bg-white/10">
                            <div
                              className="h-full rounded-full bg-rose-500"
                              style={{ width: `${Math.min(100, Math.max(5, item.sharePct))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            );
          })()}

          {/* 按学科一键进入各科诊断 */}
          {courses.length > 0 ? (
            <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="heading-section">各科掌握度诊断</h2>
                  <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                    点击任一课程查看该学科的笔记覆盖、词库沉淀与闪卡转化详情
                  </p>
                </div>
                <Link
                  href="/workspace"
                  className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                >
                  <Network className="h-3.5 w-3.5" />
                  图谱
                </Link>
              </div>
              <div className="no-scrollbar mt-3 flex items-center gap-2 overflow-x-auto pb-0.5">
                {courses.map((course) => (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => {
                      setSelectedReportCourseId(course.id);
                      setActiveTab("course");
                    }}
                    className="liquid-glass-action shrink-0 !min-h-[34px] !rounded-full !px-3.5 !text-[12px]"
                  >
                    <FileBarChart2 className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                    <span>{course.name}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* 个人薄弱点画像（汇总疑问/纠错/易忘闪卡/变式未过） */}
          <WeaknessProfileCard courses={courses} />

          {/* 笔记质量核对概览 */}
          <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="heading-section">笔记核对质量</h2>
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            </div>
            <ul className="mt-3.5 grid gap-2.5 text-[12.5px] text-fg-muted sm:grid-cols-2">
              <li className="flex items-center justify-between rounded-xl bg-surface-muted/45 px-3 py-2">
                <span>已人工核对笔记</span>
                <span className="font-semibold tabular-nums text-primary">{data.verifiedNotes} 条</span>
              </li>
              <li className="flex items-center justify-between rounded-xl bg-surface-muted/45 px-3 py-2">
                <span>待复核低置信笔记</span>
                <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">{data.lowConfidenceNotes} 条</span>
              </li>
              <li className="flex items-center justify-between rounded-xl bg-surface-muted/45 px-3 py-2">
                <span>音画出处关联</span>
                <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{data.evidenceLinks} 条</span>
              </li>
              <li className="flex items-center justify-between rounded-xl bg-surface-muted/45 px-3 py-2">
                <span>低置信提醒命中</span>
                <span className="font-semibold tabular-nums text-fg">
                  {data.lowConfidenceRecall === null ? "—" : percent(data.lowConfidenceRecall)}
                </span>
              </li>
            </ul>
          </section>

          {/* 系统性能与模型用量（默认折叠，避免打扰日常学习复盘） */}
          <details className="liquid-glass-card group min-w-0 p-4 sm:p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[13px] font-medium text-fg-muted hover:text-fg">
              <span className="inline-flex items-center gap-2">
                <Gauge className="h-4 w-4 text-fg-subtle" />
                <span>运行速度、省流与模型用量详情</span>
              </span>
              <ChevronDown className="h-4 w-4 text-fg-subtle transition-transform group-open:rotate-180" />
            </summary>

            <div className="mt-4 space-y-4">
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                <section className="rounded-2xl border border-stroke/55 bg-surface/65 p-4 dark:bg-white/[0.04]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-fg">录音与拍照省流</h3>
                    <CloudOff className="h-4 w-4 text-fg-subtle" />
                  </div>
                  <p data-testid="edge-savings" className="kpi-value mt-2.5 text-amber-600 dark:text-amber-400">
                    {hasEdgeSamples ? percent(data.edgeFilter.bandwidthSavingsPct) : "—"}
                  </p>
                  <p className="mt-1 text-[12px] text-fg-muted">
                    {hasEdgeSamples
                      ? `静音跳过 ${data.edgeFilter.vadSkipEvents} 次 · 模糊提醒 ${data.edgeFilter.blurWarnEvents} 次`
                      : "开启课堂录音与拍板书后自动统计省流"}
                  </p>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-2 rounded-full bg-amber-500 transition-all"
                      style={{
                        width: `${hasEdgeSamples ? Math.max(3, data.edgeFilter.bandwidthSavingsPct * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] tabular-nums text-fg-subtle">
                    已省 {Math.round(data.edgeFilter.bytesAvoided / 1024)} KB / 总计{" "}
                    {Math.round(data.edgeFilter.bytesTotal / 1024)} KB
                  </p>
                </section>

                <section className="rounded-2xl border border-stroke/55 bg-surface/65 p-4 dark:bg-white/[0.04]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-fg">多端同步响应</h3>
                    <Activity className="h-4 w-4 text-fg-subtle" />
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    <div className="rounded-2xl border border-stroke/55 bg-surface px-3 py-3 text-center dark:bg-white/5">
                      <p className="kpi-value text-primary" data-testid="sync-p50">
                        {data.syncLatency.p50Ms === null ? "—" : `${Math.round(data.syncLatency.p50Ms)}ms`}
                      </p>
                      <p className="kpi-label mt-1">常规延迟</p>
                    </div>
                    <div className="rounded-2xl border border-stroke/55 bg-surface px-3 py-3 text-center dark:bg-white/5">
                      <p className="kpi-value text-primary" data-testid="sync-p95">
                        {data.syncLatency.p95Ms === null ? "—" : `${Math.round(data.syncLatency.p95Ms)}ms`}
                      </p>
                      <p className="kpi-label mt-1">峰值延迟</p>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    手机录课、平板批注与电脑复盘之间的实时同步耗时。
                  </p>
                </section>
              </div>

              <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-2xl border border-stroke/55 bg-surface/65 p-4 dark:bg-white/[0.04]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-fg">AI 任务耗时</h3>
                    <Gauge className="h-4 w-4 text-fg-subtle" />
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {data.modelLatency.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-stroke px-4 py-5 text-center text-[12px] text-fg-subtle">
                        暂无 AI 任务调用记录。
                      </p>
                    ) : (
                      data.modelLatency.map((item) => (
                        <div key={item.key} className="min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[12px]">
                            <span className="font-medium text-fg">{labelForTask(item.key)}</span>
                            <span className="font-mono text-[11px] tabular-nums text-fg-subtle">
                              {item.count} 次 · 平均 {((item.p50Ms || 0) / 1000).toFixed(1)}s
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-1.5 rounded-full bg-primary"
                              style={{ width: `${Math.max(3, ((item.p95Ms || 0) / maxP95) * 100)}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-stroke/55 bg-surface/65 p-4 dark:bg-white/[0.04]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-fg">模型 Token 用量</h3>
                    <Cpu className="h-4 w-4 text-fg-subtle" />
                  </div>
                  <div className="mt-3 space-y-2">
                    {data.tokenBreakdown.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-stroke px-4 py-5 text-center text-[12px] text-fg-subtle">
                        暂无 Token 消耗记录。
                      </p>
                    ) : (
                      data.tokenBreakdown.map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-stroke/55 bg-surface px-3 py-2 text-[12px] dark:bg-white/5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-fg">{labelForTask(item.key)}</p>
                            <p className="mt-0.5 font-mono text-[10.5px] tabular-nums text-fg-subtle">
                              输入 {item.promptTokens} · 输出 {item.completionTokens}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono text-[12.5px] font-semibold tabular-nums text-primary">
                            {item.totalTokens}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            </div>
          </details>

          <section className="liquid-glass-card flex items-center justify-between gap-2 px-4 py-3 text-[11.5px] text-fg-subtle">
            <div
              className="flex items-center gap-1.5"
              data-testid="analytics-generated-at"
              data-generated-at={data.generatedAt}
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              数据更新于 {formatDateTime(data.generatedAt)}
            </div>
          </section>
        </div>
      ) : !error ? (
        <div className="liquid-glass-card p-10 text-center text-[13px] text-fg-subtle">
          暂无可展示的统计数据。
        </div>
      ) : null}
        </>
      )}
    </AppShell>
  );
}

/** 学习概览与学情统计页面入口，整合学习时长、知识图谱与薄弱项评估。 */
export default function AnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <AnalyticsContent />
    </Suspense>
  );
}
