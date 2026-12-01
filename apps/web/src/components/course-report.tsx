"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookMarked,
  CalendarDays,
  FileBarChart2,
  FolderKanban,
  Layers,
  Loader2,
  Mic,
  Network,
  RefreshCw,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { errorMessage, fetchCourseEvaluation } from "@/lib/api";
import { filterRealCourses } from "@/lib/course-filters";
import type { Course, CourseEvaluationOut, SessionSummary } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

interface CourseReportProps {
  courseId?: string | null;
  /** 嵌入学情统计页「各科诊断」标签时隐藏独立 AppShell 外壳 */
  embedded?: boolean;
}

/** UI 组件：渲染课程学习报告界面与交互。 */
export function CourseReport({ courseId: initialCourseId, embedded = false }: CourseReportProps) {
  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();

  const courses = useMemo(() => {
    const raw: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    (coursesQuery.data ?? []).forEach((c: Course) => {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        raw.push({ id: c.id, name: c.name });
      }
    });
    (sessionsQuery.data ?? []).forEach((s: SessionSummary) => {
      if (s.courseId && s.courseName && !seenIds.has(s.courseId)) {
        seenIds.add(s.courseId);
        raw.push({ id: s.courseId, name: s.courseName });
      }
    });
    return filterRealCourses(raw);
  }, [coursesQuery.data, sessionsQuery.data]);

  const [activeCourseId, setActiveCourseId] = useState<string>(initialCourseId || "");
  const [evaluation, setEvaluation] = useState<CourseEvaluationOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCourseId) {
      setActiveCourseId(initialCourseId);
    }
  }, [initialCourseId]);

  useEffect(() => {
    if (!activeCourseId && courses.length > 0) {
      setActiveCourseId(courses[0].id);
    } else if (!activeCourseId && !coursesQuery.isLoading && !sessionsQuery.isLoading) {
      setLoading(false);
    }
  }, [activeCourseId, courses, coursesQuery.isLoading, sessionsQuery.isLoading]);

  const loadEvaluation = async (cid: string) => {
    if (!cid) {
      setEvaluation(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCourseEvaluation(cid);
      setEvaluation(data);
    } catch (caught) {
      setEvaluation(null);
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!activeCourseId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchCourseEvaluation(activeCourseId)
      .then((data) => {
        if (!cancelled) setEvaluation(data);
      })
      .catch((caught) => {
        if (!cancelled) {
          setEvaluation(null);
          setError(errorMessage(caught).message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeCourseId]);

  const confidence = evaluation?.avgAudioConfidence;
  const confidenceLabel = confidence == null ? "—" : `${Math.round(confidence * 100)}%`;

  const innerContent = (
    <div className={cn("min-w-0 space-y-4 pb-6", !embedded && "mx-auto max-w-2xl lg:max-w-4xl")}>
        {/* 学科切换胶囊栏（支持手机单手 1 键切换各学科） */}
        {courses.length > 0 ? (
          <section className="liquid-glass-card min-w-0 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 pb-2.5">
              <span className="text-[12px] font-medium text-fg-subtle">选择学科查看报告</span>
              <span className="font-mono text-[11px] text-fg-subtle">{courses.length} 门课程</span>
            </div>
            <div
              className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
              data-testid="report-course-tabs"
            >
              {courses.map((course) => {
                const active = course.id === activeCourseId;
                return (
                  <button
                    key={course.id}
                    type="button"
                    data-testid={`report-course-tab-${course.id}`}
                    onClick={() => setActiveCourseId(course.id)}
                    className={cn(
                      "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                      active
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    {course.name}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <InlineErrorBanner message={error} />

        {loading ? (
          <div className="liquid-glass-card flex items-center justify-center py-14 text-[12.5px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在计算学科学习量化指标…
          </div>
        ) : !activeCourseId ? (
          <div
            data-testid="report-empty-state"
            className="liquid-glass-card rounded-2xl px-6 py-10 text-center"
          >
            <FileBarChart2 className="mx-auto h-9 w-9 text-purple-500/70" />
            <h3 className="mt-3 text-[15px] font-semibold text-fg">还没有可分析的学科课程</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-fg-muted">
              导入课表或录制第一堂课后，系统会自动为每门学科生成笔记覆盖度、词库沉淀与闪卡转化报告。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Link
                href="/timetable"
                className="liquid-glass-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
              >
                <CalendarDays className="h-4 w-4" />
                导入课表
              </Link>
              <Link
                href="/capture"
                className="liquid-glass-action !min-h-[38px] !rounded-xl !px-4 !text-[12.5px]"
              >
                <Mic className="h-4 w-4 text-rose-500" />
                开始录课
              </Link>
            </div>
          </div>
        ) : !evaluation ? (
          <div className="liquid-glass-card rounded-2xl p-10 text-center text-[13px] text-fg-subtle">
            暂无该课程的量化评估数据
          </div>
        ) : (
          <div className="space-y-4" data-testid="report-content">
            {/* 核心指标 4 宫格 */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="liquid-glass-card p-3.5 text-center sm:p-4">
                <p className="kpi-value">{evaluation.sessionCount}</p>
                <p className="kpi-label mt-1">课堂节数</p>
              </div>
              <div className="liquid-glass-card p-3.5 text-center sm:p-4">
                <p className="kpi-value text-primary">{evaluation.notesTotal}</p>
                <p className="kpi-label mt-1">结构化笔记</p>
              </div>
              <div className="liquid-glass-card p-3.5 text-center sm:p-4">
                <p className="kpi-value text-emerald-600">
                  {Math.round(evaluation.evidenceCoverage * 100)}%
                </p>
                <p className="kpi-label mt-1">证据链覆盖</p>
              </div>
              <div className="liquid-glass-card p-3.5 text-center sm:p-4">
                <p className="kpi-value text-amber-600">{confidenceLabel}</p>
                <p className="kpi-label mt-1">转写置信度</p>
              </div>
            </div>

            {/* 学科深度效能卡 */}
            <section className="liquid-glass-card min-w-0 space-y-4 p-4 sm:p-5">
              <div className="flex items-center justify-between border-b border-stroke/50 pb-2.5">
                <h3 className="heading-section">学科学习效能指标</h3>
                <span className="rounded-full bg-white/75 px-2.5 py-0.5 font-mono text-[11px] text-fg-subtle">
                  {evaluation.courseName} · {evaluation.sessionCount} 节课
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-white/70 bg-white/65 p-3.5 dark:bg-white/5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-fg">端侧省流效率</span>
                    <span className="font-mono text-[14.5px] font-semibold text-primary">
                      {Math.round(evaluation.edgeBandwidthSavingsPct * 100)}%
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{
                        width: `${Math.min(100, Math.round(evaluation.edgeBandwidthSavingsPct * 100))}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    端侧静音过滤与板书预检带来的流量与上传耗时节省。
                  </p>
                </div>

                <div className="rounded-2xl border border-white/70 bg-white/65 p-3.5 dark:bg-white/5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-fg">专业词库沉淀</span>
                    <span className="font-mono text-[14.5px] font-semibold text-emerald-600">
                      {evaluation.glossaryTermsCount} 词
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all"
                      style={{
                        width: `${Math.min(100, (evaluation.glossaryTermsCount / 30) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    学科高频术语持续沉淀，反哺录音转写与公式整理准确度。
                  </p>
                </div>

                <div className="rounded-2xl border border-white/70 bg-white/65 p-3.5 dark:border-white/10 dark:bg-white/5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-fg">记忆闪卡转化</span>
                    <span className="font-mono text-[14.5px] font-semibold text-amber-600 dark:text-amber-400">
                      {evaluation.flashcardsTotal} 张
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all"
                      style={{
                        width: `${Math.min(100, evaluation.notesTotal > 0 ? Math.round((evaluation.flashcardsTotal / Math.max(10, evaluation.notesTotal)) * 100) : evaluation.flashcardsTotal > 0 ? 100 : 0)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    基于智能间隔记忆节奏，支持联网与断网离线刷卡巩固。
                  </p>
                </div>

                <div className="rounded-2xl border border-white/70 bg-white/65 p-3.5 dark:border-white/10 dark:bg-white/5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-fg">人工核对与订正</span>
                    <span className="font-mono text-[14.5px] font-semibold text-primary">
                      {evaluation.correctionsTotal} 处
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-indigo-500 transition-all"
                      style={{
                        width: `${Math.min(100, evaluation.notesTotal > 0 ? Math.round((evaluation.correctionsTotal / Math.max(1, evaluation.notesTotal)) * 100) : 0)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    结合录音与板书核对转写偏差，同步沉淀学科术语词库。
                  </p>
                </div>
              </div>
            </section>

            {/* 本学科直达联动操作 */}
            <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
              <h4 className="text-[13px] font-semibold text-fg">本学科快捷联动</h4>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Link
                  href={`/review?courseId=${encodeURIComponent(activeCourseId)}`}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-xl !text-[12px]"
                >
                  <Layers className="h-3.5 w-3.5 text-teal-600" />
                  刷本课闪卡
                </Link>
                <Link
                  href={`/terms?courseId=${encodeURIComponent(activeCourseId)}`}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-xl !text-[12px]"
                >
                  <BookMarked className="h-3.5 w-3.5 text-rose-600" />
                  维护词库
                </Link>
                <Link
                  href={`/courseware?courseId=${encodeURIComponent(activeCourseId)}`}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-xl !text-[12px]"
                >
                  <FolderKanban className="h-3.5 w-3.5 text-sky-600" />
                  课件仓库
                </Link>
                <Link
                  href={`/workspace?courseId=${encodeURIComponent(activeCourseId)}`}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-xl !text-[12px]"
                >
                  <Network className="h-3.5 w-3.5 text-blue-600" />
                  知识图谱
                </Link>
              </div>
            </section>

            {/* 统计范围说明 */}
            <section className="liquid-glass-card min-w-0 p-4 text-[12px] leading-relaxed text-fg-muted">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-medium text-fg">统计范围</h4>
                <Link
                  href="/analytics"
                  className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-primary hover:underline"
                >
                  全部统计
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              <p className="mt-1.5">
                汇总本课程已记录的 {evaluation.sessionCount} 节课堂与 {evaluation.audioSegmentCount ?? 0} 段录音片段
                {evaluation.sampleStartedAt && evaluation.sampleEndedAt
                  ? `（${formatDateTime(evaluation.sampleStartedAt)} 至 ${formatDateTime(evaluation.sampleEndedAt)}）`
                  : ""}
                ，报告生成于 {formatDateTime(evaluation.generatedAt)}。
              </p>
            </section>
          </div>
        )}
      </div>
  );

  if (embedded) return innerContent;

  return (
    <AppShell
      active="analytics"
      title="学科学习报告"
      subtitle={
        evaluation?.courseName
          ? `${evaluation.courseName} · 学习效能与知识掌握诊断`
          : "按学科量化课堂积累、词库与闪卡转化"
      }
      mobileBack={{ href: "/analytics", label: "学情统计" }}
      actions={
        activeCourseId ? (
          <button
            type="button"
            onClick={() => void loadEvaluation(activeCourseId)}
            aria-label="刷新报告"
            className="liquid-glass-action !min-h-[34px] !rounded-full !px-2.5 !text-[12px]"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        ) : undefined
      }
    >
      {innerContent}
    </AppShell>
  );
}
