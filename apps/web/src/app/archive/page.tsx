"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  ArrowUpRight,
  Atom,
  BookOpen,
  Briefcase,
  Cpu,
  Globe,
  GraduationCap,
  Info,
  Loader2,
  Search,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { ArchiveSkeleton } from "@/components/ui/skeleton";
import { hapticSuccess } from "@/lib/haptics";
import {
  archiveCourse,
  archiveSemester,
  errorMessage,
  fetchArchivedCourseDetail,
  fetchArchiveVault,
  restoreCourse,
  restoreSemester,
  type ArchiveCourseCard,
  type ArchivedCourseDetailOut,
  type ArchiveVaultOut,
} from "@/lib/api";
import { buildSessionLink } from "@/lib/session-link";
import { cn } from "@/lib/utils";

type VaultMode = "vault" | "manage";
type DetailTab = "sessions" | "courseware" | "flashcards" | "extras";

/** 格式化short日期。 */
function formatShortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 解析定位课程visual。 */
function resolveCourseVisual(disciplineCategory: string, name: string) {
  const cat = (disciplineCategory || "").toLowerCase();
  if (cat === "science" || /物理|化学|生物|数学|微积分|概率|代数/.test(name)) {
    return {
      Icon: Atom,
      cls: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    };
  }
  if (cat === "engineering" || /计算机|算法|图像|机器|软件|电路|信号|控制|工程/.test(name)) {
    return {
      Icon: Cpu,
      cls: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    };
  }
  if (cat === "business" || /经济|金融|管理|会计/.test(name)) {
    return {
      Icon: Briefcase,
      cls: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    };
  }
  if (cat === "language" || /英语|外语|日语|法语|双语/.test(name)) {
    return {
      Icon: Globe,
      cls: "bg-teal-500/12 text-teal-600 dark:text-teal-400",
    };
  }
  if (cat === "humanities" || /历史|哲学|文学|思想|法学|心理/.test(name)) {
    return {
      Icon: GraduationCap,
      cls: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    };
  }
  return {
    Icon: BookOpen,
    cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  };
}

/** 页面组件：渲染学期归档vault视图并管理页面交互状态。 */
export default function ArchiveVaultPage() {
  const queryClient = useQueryClient();

  const [vault, setVault] = useState<ArchiveVaultOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    message: string;
    undoAction?: { label: string; run: () => Promise<void> };
  } | null>(null);
  const [confirmArchiveSem, setConfirmArchiveSem] = useState<{
    id: string;
    name: string;
    isCurrent: boolean;
  } | null>(null);
  const [mode, setMode] = useState<VaultMode>("vault");
  const [selectedSemesterKey, setSelectedSemesterKey] = useState<string>("all");
  const [editingVault, setEditingVault] = useState(false);
  const [showInfoStrip, setShowInfoStrip] = useState(true);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Archived course deep inspection dialog
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<ArchivedCourseDetailOut | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("sessions");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadVault = useCallback(async (q?: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchArchiveVault(q);
      setVault(data);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVault(debouncedQuery);
  }, [debouncedQuery, loadVault]);

  // 操作反馈改为自动消失的轻提示 Toast（含撤销操作时延长至 5.5 秒），避免与顶部说明条重叠
  useEffect(() => {
    if (!notice) return;
    const duration = notice.undoAction ? 5500 : 3200;
    const timer = window.setTimeout(() => setNotice(null), duration);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const invalidateWorkspaceCaches = useCallback(() => {
    void queryClient.invalidateQueries();
  }, [queryClient]);

  /** 执行整学期一键归档并刷新封存库列表与查询缓存。 */
  async function handleArchiveSemester(semesterId: string, semesterName: string) {
    if (busyKey) return;
    setBusyKey(`archive-sem:${semesterId}`);
    setError(null);
    try {
      const res = await archiveSemester(semesterId);
      const skippedNote =
        res.skippedSharedCourseIds.length > 0
          ? `（已自动保留 ${res.skippedSharedCourseIds.length} 门仍在其他活跃学期修读的课程）`
          : "";
      setNotice({
        message: `已归档学期「${semesterName}」及其 ${res.archivedCoursesCount} 门课程${skippedNote}。`,
        undoAction: {
          label: "撤销",
          run: () => handleRestoreSemester(semesterId, semesterName),
        },
      });
      hapticSuccess();
      invalidateWorkspaceCaches();
      await loadVault(debouncedQuery);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setBusyKey(null);
    }
  }

  /** 将已归档学期恢复为当前活跃状态并同步刷新数据。 */
  async function handleRestoreSemester(semesterId: string, semesterName: string) {
    if (busyKey) return;
    setBusyKey(`restore-sem:${semesterId}`);
    setError(null);
    try {
      const res = await restoreSemester(semesterId);
      setNotice({
        message: `已还原学期「${semesterName}」及 ${res.restoredCoursesCount} 门课程到当期工作区。`,
      });
      hapticSuccess();
      setSelectedSemesterKey("all");
      invalidateWorkspaceCaches();
      await loadVault(debouncedQuery);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setBusyKey(null);
    }
  }

  /** 将单个课程及其历史资料归档至学期封存库。 */
  async function handleArchiveCourse(course: ArchiveCourseCard) {
    if (busyKey) return;
    setBusyKey(`archive-course:${course.id}`);
    setError(null);
    try {
      await archiveCourse(course.id, course.archivedSemester || course.term || undefined);
      hapticSuccess();
      setNotice({
        message: `课程「${course.name}」已移入归档库，首页与复习队列已自动清空该课干扰。`,
        undoAction: {
          label: "撤销",
          run: () => handleRestoreCourse(course.id, course.name),
        },
      });
      invalidateWorkspaceCaches();
      await loadVault(debouncedQuery);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setBusyKey(null);
    }
  }

  /** 从封存库恢复指定课程至日常活跃课程列表。 */
  async function handleRestoreCourse(courseId: string, courseName: string) {
    if (busyKey) return;
    setBusyKey(`restore-course:${courseId}`);
    setError(null);
    try {
      await restoreCourse(courseId);
      hapticSuccess();
      setNotice({ message: `课程「${courseName}」已还原至当期工作区。` });
      if (detailData?.course.id === courseId) {
        setDetailOpen(false);
      }
      invalidateWorkspaceCaches();
      await loadVault(debouncedQuery);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setBusyKey(null);
    }
  }

  /** 加载并打开已归档课程的课堂、课件与笔记只读详情弹窗。 */
  async function openCourseDetail(courseId: string) {
    setDetailOpen(true);
    setDetailTab("sessions");
    setDetailLoading(true);
    setDetailError(null);
    setDetailData(null);
    try {
      const data = await fetchArchivedCourseDetail(courseId);
      setDetailData(data);
    } catch (err) {
      setDetailError(errorMessage(err).message);
    } finally {
      setDetailLoading(false);
    }
  }

  const summary = vault?.summary ?? {
    archivedCoursesCount: 0,
    archivedSemestersCount: 0,
    totalSessions: 0,
    totalNotes: 0,
    totalFlashcards: 0,
    totalHomework: 0,
    totalCourseware: 0,
    totalTerms: 0,
  };

  const semesters = useMemo(() => vault?.semesters ?? [], [vault?.semesters]);
  const activeSemesters = useMemo(() => vault?.activeSemesters ?? [], [vault?.activeSemesters]);
  const activeCourses = useMemo(() => vault?.activeCourses ?? [], [vault?.activeCourses]);

  const visibleSemesterGroups = useMemo(() => {
    if (selectedSemesterKey === "all") return semesters;
    return semesters.filter(
      (g) => (g.semesterId || g.semesterName) === selectedSemesterKey,
    );
  }, [selectedSemesterKey, semesters]);

  return (
    <AppShell
      active="notes"
      title="归档库"
      mobileBack={{ href: "/tools", label: "工具" }}
    >
      <div className="mx-auto max-w-2xl space-y-3.5 pb-10 pt-1 lg:max-w-4xl" data-testid="archive-vault-page">
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />

        {/* 1. 顶部搜索框（对齐今日校园服务中心目录样式） */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="archive-search-input"
            placeholder="搜索归档或当期课程、学期名称..."
            className="input-base h-10 w-full rounded-2xl pl-10 pr-9 text-[13.5px]"
          />
          {searchInput ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchInput("")}
              className="absolute right-2.5 top-1/2 z-10 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {/* 2. 可关闭轻量知识保留说明条（顶部仅保留这一条提示，不再堆叠双横幅） */}
        {showInfoStrip ? (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-primary/8 px-3 py-2 text-[12px] text-primary dark:bg-primary/14">
            <span className="flex min-w-0 items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                归档不删数据，AI 助教与检索随时可用
              </span>
            </span>
            <button
              type="button"
              aria-label="关闭归档说明"
              onClick={() => setShowInfoStrip(false)}
              className="shrink-0 rounded-full p-0.5 text-primary/70 hover:text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {/* 3. 单行紧凑资产统计条（不占首屏高度） */}
        <section
          data-testid="archive-summary-metrics"
          className="grid grid-cols-4 divide-x divide-stroke/50 rounded-[18px] bg-surface py-2.5 text-center shadow-[var(--sp-shadow-card)] dark:divide-white/10 dark:ring-1 dark:ring-white/10"
        >
          <div>
            <p className="text-[16px] font-semibold tabular-nums text-fg">
              {summary.archivedCoursesCount}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-muted">归档课程</p>
          </div>
          <div>
            <p className="text-[16px] font-semibold tabular-nums text-fg">
              {summary.totalNotes}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-muted">沉淀笔记</p>
          </div>
          <div>
            <p className="text-[16px] font-semibold tabular-nums text-fg">
              {summary.totalFlashcards}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-muted">沉淀闪卡</p>
          </div>
          <div>
            <p className="text-[16px] font-semibold tabular-nums text-fg">
              {summary.totalCourseware}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-muted">沉淀课件</p>
          </div>
        </section>

        {/* 4. 学期筛选胶囊条 + ⇄ 视图切换/编辑控制行（带右侧渐隐遮罩） */}
        <div className="space-y-2">
          {mode === "vault" && semesters.length > 0 ? (
            <ScrollFadeStrip testId="archive-semester-pills" fadeRightPx={38}>
              <button
                type="button"
                onClick={() => setSelectedSemesterKey("all")}
                className={cn(
                  "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition",
                  selectedSemesterKey === "all"
                    ? "border border-primary/50 bg-primary/12 text-primary dark:bg-primary/18"
                    : "bg-surface text-fg-muted shadow-xs hover:text-fg dark:ring-1 dark:ring-white/10",
                )}
              >
                全部归档 ({summary.archivedCoursesCount})
              </button>
              {semesters.map((g) => {
                const key = g.semesterId || g.semesterName;
                const active = selectedSemesterKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedSemesterKey(key)}
                    className={cn(
                      "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition",
                      active
                        ? "border border-primary/50 bg-primary/12 text-primary dark:bg-primary/18"
                        : "bg-surface text-fg-muted shadow-xs hover:text-fg dark:ring-1 dark:ring-white/10",
                    )}
                  >
                    {g.semesterName} ({g.courses.length})
                  </button>
                );
              })}
            </ScrollFadeStrip>
          ) : null}

          <div className="flex items-center justify-between gap-2 px-0.5">
            {mode === "vault" ? (
              <button
                type="button"
                data-testid="archive-tab-manage"
                onClick={() => {
                  setEditingVault(false);
                  setMode("manage");
                }}
                className="pressable inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>切换至收纳旧学期 ({activeCourses.length})</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="archive-tab-vault"
                onClick={() => setMode("vault")}
                className="pressable inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>返回已归档库 ({summary.archivedCoursesCount})</span>
              </button>
            )}

            {mode === "vault" && summary.archivedCoursesCount > 0 ? (
              <button
                type="button"
                data-testid="archive-edit-toggle"
                onClick={() => setEditingVault((prev) => !prev)}
                className={cn(
                  "pressable rounded-full px-3 py-1 text-[12px] font-medium transition",
                  editingVault
                    ? "liquid-glass-primary"
                    : "bg-surface text-fg-muted shadow-xs hover:text-primary",
                )}
              >
                {editingVault ? "完成" : "编辑还原"}
              </button>
            ) : (
              <Link
                href="/timetable/manage"
                className="text-[12px] font-medium text-fg-muted hover:text-primary"
              >
                学期管理
              </Link>
            )}
          </div>
        </div>

        {/* 5. 主体内容：按学期分区的 4 列课程图标网格 / 收纳视图 */}
        {loading && !vault ? (
          <ArchiveSkeleton />
        ) : mode === "vault" ? (
          visibleSemesterGroups.length === 0 ? (
            <section
              data-testid="archive-empty-state"
              className="flex flex-col items-center justify-center rounded-[22px] bg-surface px-6 py-11 text-center shadow-[var(--sp-shadow-card)]"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                <Archive className="h-6 w-6" />
              </span>
              <h3 className="mt-3 text-[15px] font-semibold text-fg">
                {debouncedQuery ? "未找到匹配的归档课程" : "归档库目前为空"}
              </h3>
              <p className="mt-1.5 max-w-sm text-[12.5px] leading-5 text-fg-muted">
                {debouncedQuery
                  ? "换个关键词试试，或切换到「收纳旧学期」查找当期课程。"
                  : "切到新学期后，将旧学期或结课课程一键收纳进来，既保留长期知识沉淀，又让首页与复习队列保持清爽。"}
              </p>
              {!debouncedQuery ? (
                <button
                  type="button"
                  onClick={() => setMode("manage")}
                  className="liquid-glass-primary pressable mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium"
                >
                  <Archive className="h-3.5 w-3.5" />
                  去收纳旧学期 / 课程
                </button>
              ) : null}
            </section>
          ) : (
            <div className="space-y-4" data-testid="archive-semester-list">
              {visibleSemesterGroups.map((group) => {
                const restoringSem = busyKey === `restore-sem:${group.semesterId}`;
                return (
                  <section
                    key={`${group.semesterId || "label"}-${group.semesterName}`}
                    data-testid={
                      group.semesterId
                        ? `archived-semester-group-${group.semesterId}`
                        : "archived-semester-group"
                    }
                    className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)]"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <h3 className="truncate text-[14.5px] font-semibold text-fg">
                          {group.semesterName}
                        </h3>
                        <span className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                          {group.isSemesterArchived ? "整学期" : "单课"}
                        </span>
                        <span className="text-[12px] text-fg-subtle">
                          ({group.courses.length})
                        </span>
                      </div>

                      {group.semesterId && group.isSemesterArchived ? (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          data-testid={`restore-semester-${group.semesterId}`}
                          onClick={() =>
                            void handleRestoreSemester(group.semesterId!, group.semesterName)
                          }
                          className="pressable inline-flex items-center gap-1 rounded-full bg-primary/8 px-2.5 py-1 text-[11.5px] font-medium text-primary hover:bg-primary/14 disabled:opacity-50"
                        >
                          {restoringSem ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ArchiveRestore className="h-3 w-3" />
                          )}
                          还原整学期
                        </button>
                      ) : null}
                    </div>

                    {group.courses.length === 0 ? (
                      <p className="rounded-xl bg-surface-muted/50 px-3 py-2.5 text-[12px] text-fg-subtle">
                        该学期已归档（其关联课程均已在其他活跃学期继续修读）。
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 gap-x-2.5 gap-y-3.5 sm:grid-cols-4">
                        {group.courses.map((course) => {
                          const { Icon, cls } = resolveCourseVisual(
                            course.disciplineCategory,
                            course.name,
                          );
                          const restoringCourse = busyKey === `restore-course:${course.id}`;
                          return (
                            <div
                              key={course.id}
                              data-testid={`archived-course-card-${course.id}`}
                              className={cn(
                                "relative flex min-w-0 flex-col items-center rounded-2xl px-1.5 py-2 text-center transition",
                                editingVault
                                  ? "bg-primary/6 ring-1 ring-primary/20"
                                  : "hover:bg-surface-muted/60",
                              )}
                            >
                              {editingVault ? (
                                <button
                                  type="button"
                                  disabled={Boolean(busyKey)}
                                  data-testid={`restore-course-${course.id}`}
                                  aria-label={`还原课程 ${course.name}`}
                                  onClick={() => void handleRestoreCourse(course.id, course.name)}
                                  className="absolute -right-0.5 -top-0.5 z-10 flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90 disabled:opacity-50"
                                >
                                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-white shadow-sm ring-2 ring-surface">
                                    {restoringCourse ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <ArchiveRestore className="h-3 w-3" />
                                    )}
                                  </span>
                                </button>
                              ) : null}

                              <button
                                type="button"
                                data-testid={`archive-course-detail-${course.id}`}
                                title={course.name}
                                onClick={() =>
                                  editingVault
                                    ? void handleRestoreCourse(course.id, course.name)
                                    : void openCourseDetail(course.id)
                                }
                                className="pressable flex w-full min-w-0 flex-col items-center gap-1.5"
                              >
                                <span
                                  className={cn(
                                    "relative flex h-12 w-12 items-center justify-center rounded-[15px]",
                                    cls,
                                  )}
                                >
                                  <Icon className="h-[22px] w-[22px]" strokeWidth={1.9} />
                                  {course.noteCount > 0 ? (
                                    <span className="absolute -bottom-1 -right-1 rounded-full bg-surface px-1.5 py-[1px] text-[9.5px] font-semibold tabular-nums text-fg-muted shadow-xs ring-1 ring-stroke/70">
                                      {course.noteCount}
                                    </span>
                                  ) : null}
                                </span>
                                <span className="w-full truncate text-[12px] font-medium leading-snug text-fg">
                                  {course.name}
                                </span>
                                <span className="w-full truncate text-[10.5px] text-fg-subtle tabular-nums">
                                  {course.sessionCount} 课堂 · {course.flashcardCount} 闪卡
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )
        ) : (
          /* 收纳旧学期 / 课程（同样采用紧凑学期条 + 4 列课程图标宫格） */
          <div className="space-y-4" data-testid="archive-manage-panel">
            {/* 1. 整学期一键收纳 */}
            <section className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)]">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 className="text-[14.5px] font-semibold text-fg">整学期一键归档</h3>
                <span className="text-[11.5px] text-fg-subtle">跨学期在修课自动保留</span>
              </div>

              {activeSemesters.length === 0 ? (
                <p className="rounded-xl bg-surface-muted/55 px-3.5 py-3 text-[12.5px] text-fg-subtle">
                  当前没有待归档学期，可直接从下方宫格按单门课程收纳。
                </p>
              ) : (
                <div className="divide-y divide-stroke/45">
                  {activeSemesters.map((sem) => {
                    const archivingSem = busyKey === `archive-sem:${sem.id}`;
                    return (
                      <div
                        key={sem.id}
                        data-testid={`active-semester-card-${sem.id}`}
                        className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[14px] font-semibold text-fg">
                              {sem.name}
                            </span>
                            {sem.isCurrent ? (
                              <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                当前
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">
                            {sem.activeCourseCount} 门课 · {sem.sessionCount} 课堂 ·{" "}
                            {sem.flashcardCount} 闪卡 · {sem.coursewareCount} 课件
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          data-testid={`archive-semester-${sem.id}`}
                          onClick={() => {
                            if (sem.isCurrent) {
                              setConfirmArchiveSem({
                                id: sem.id,
                                name: sem.name,
                                isCurrent: sem.isCurrent,
                              });
                            } else {
                              void handleArchiveSemester(sem.id, sem.name);
                            }
                          }}
                          className="pressable inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/12 px-3 py-1.5 text-[12px] font-medium text-amber-700 hover:bg-amber-500/18 disabled:opacity-50 dark:text-amber-300"
                        >
                          {archivingSem ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                          归档整学期
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 2. 单门课程 4 列图标网格收纳 */}
            <section className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)]">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 className="text-[14.5px] font-semibold text-fg">
                  按单门课程收纳
                  <span className="ml-1.5 text-[12px] font-normal text-fg-subtle">
                    ({activeCourses.length})
                  </span>
                </h3>
                <span className="text-[11.5px] text-fg-subtle">点击课程即可移入归档库</span>
              </div>

              {activeCourses.length === 0 ? (
                <p className="py-6 text-center text-[12.5px] text-fg-subtle">
                  {debouncedQuery ? "未找到匹配的当期课程" : "所有课程都已收纳完毕，当期工作区非常清爽！"}
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-x-2.5 gap-y-3.5 sm:grid-cols-4">
                  {activeCourses.map((course) => {
                    const { Icon, cls } = resolveCourseVisual(
                      course.disciplineCategory,
                      course.name,
                    );
                    const archivingCourse = busyKey === `archive-course:${course.id}`;
                    return (
                      <button
                        key={course.id}
                        type="button"
                        disabled={Boolean(busyKey)}
                        data-testid={`archive-course-${course.id}`}
                        title={course.name}
                        onClick={() => void handleArchiveCourse(course)}
                        className="group pressable relative flex min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1.5 py-2 text-center transition hover:bg-surface-muted/60 active:scale-[0.97] disabled:opacity-50"
                      >
                        <span className="absolute right-1.5 top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm ring-2 ring-surface">
                          {archivingCourse ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Archive className="h-2.5 w-2.5" strokeWidth={2.4} />
                          )}
                        </span>
                        <span
                          className={cn(
                            "relative flex h-12 w-12 items-center justify-center rounded-[15px]",
                            cls,
                          )}
                        >
                          <Icon className="h-[22px] w-[22px]" strokeWidth={1.9} />
                          {course.noteCount > 0 ? (
                            <span className="absolute -bottom-1 -right-1 rounded-full bg-surface px-1.5 py-[1px] text-[9.5px] font-semibold tabular-nums text-fg-muted shadow-xs ring-1 ring-stroke/70">
                              {course.noteCount}
                            </span>
                          ) : null}
                        </span>
                        <span className="w-full truncate text-[12px] font-medium leading-snug text-fg">
                          {course.name}
                        </span>
                        <span className="w-full truncate text-[10.5px] text-fg-subtle tabular-nums">
                          {course.sessionCount} 课堂 · {course.noteCount} 笔记
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* 浮动轻提示 Toast（支持一键撤销误点归档） */}
        {notice ? (
          <div
            role="status"
            data-testid="archive-status-notice"
            className="fixed bottom-24 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-2xl bg-slate-900/92 px-4 py-2.5 text-[12.5px] leading-5 text-white shadow-lift backdrop-blur-md lg:bottom-6 dark:bg-slate-800/95"
          >
            <span className="min-w-0 flex-1">{notice.message}</span>
            {notice.undoAction ? (
              <button
                type="button"
                onClick={() => {
                  const action = notice.undoAction;
                  setNotice(null);
                  if (action) void action.run();
                }}
                className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300 transition hover:bg-white/25"
              >
                {notice.undoAction.label}
              </button>
            ) : null}
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
              className="shrink-0 rounded-full p-1 text-white/70 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <ConfirmDialog
          open={confirmArchiveSem !== null}
          onClose={() => setConfirmArchiveSem(null)}
          onConfirm={() => {
            if (!confirmArchiveSem) return;
            const target = confirmArchiveSem;
            setConfirmArchiveSem(null);
            void handleArchiveSemester(target.id, target.name);
          }}
          title="归档当前正在使用的学期？"
          consequence={
            confirmArchiveSem
              ? `「${confirmArchiveSem.name}」是你的当前学期，归档后其课程会暂时从首页和复习队列隐藏（数据不会删除，可随时还原）。`
              : ""
          }
          destructiveLabel="确认归档"
          keepLabel="暂不归档"
        />

        {/* 6. 归档课程深度只读浏览抽屉 */}
        <Dialog
          open={detailOpen}
          onClose={() => setDetailOpen(false)}
          placement="bottom"
          testId="archive-course-detail-dialog"
          title={detailData?.course.name || "归档课程资料"}
          description={
            detailData
              ? `${detailData.course.archivedSemester || detailData.course.term || "归档课程"} · 点击课堂可直达完整复盘视图`
              : "正在读取历史沉淀资料..."
          }
          footer={
            detailData ? (
              <div className="flex w-full items-center justify-between gap-2">
                <Link
                  href={`/report?courseId=${encodeURIComponent(detailData.course.id)}`}
                  className="liquid-glass-btn pressable inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-fg"
                >
                  学科报告
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  data-testid="archive-detail-restore-btn"
                  onClick={() =>
                    void handleRestoreCourse(detailData.course.id, detailData.course.name)
                  }
                  className="liquid-glass-primary pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  还原到当期
                </button>
              </div>
            ) : undefined
          }
        >
          {detailLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              正在加载课程历史资产...
            </div>
          ) : detailError ? (
            <InlineErrorBanner message={detailError} />
          ) : detailData ? (
            <div className="space-y-3">
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-surface-muted/80 p-1 text-[12px]">
                {(
                  [
                    ["sessions", `课堂 (${detailData.sessions.length})`],
                    ["courseware", `课件 (${detailData.courseware.length})`],
                    ["flashcards", `闪卡 (${detailData.flashcards.length})`],
                    ["extras", `作业/词 (${detailData.homework.length + detailData.terms.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDetailTab(key)}
                    className={cn(
                      "rounded-lg px-2 py-1.5 font-medium transition",
                      detailTab === key
                        ? "bg-surface text-fg shadow-sm"
                        : "text-fg-muted hover:text-fg",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-0.5">
                {detailTab === "sessions" ? (
                  detailData.sessions.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-fg-subtle">暂无课堂记录</p>
                  ) : (
                    detailData.sessions.map((s) => (
                      <Link
                        key={s.id}
                        href={buildSessionLink(s.id)}
                        className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-surface px-3.5 py-2.5 transition hover:border-primary/40"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-medium text-fg">{s.title}</p>
                          <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                            {formatShortDate(s.startedAt)}
                          </p>
                        </div>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-fg-subtle" />
                      </Link>
                    ))
                  )
                ) : null}

                {detailTab === "courseware" ? (
                  detailData.courseware.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-fg-subtle">暂无沉淀课件</p>
                  ) : (
                    detailData.courseware.map((cw) => (
                      <div
                        key={cw.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-surface px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-medium text-fg">{cw.title}</p>
                          <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">
                            {cw.fileName} · {cw.pageCount} 页
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium uppercase text-fg-muted">
                          {cw.fileType}
                        </span>
                      </div>
                    ))
                  )
                ) : null}

                {detailTab === "flashcards" ? (
                  detailData.flashcards.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-fg-subtle">暂无沉淀闪卡</p>
                  ) : (
                    detailData.flashcards.map((fc) => (
                      <div
                        key={fc.id}
                        className="space-y-1.5 rounded-xl border border-stroke/60 bg-surface p-3 text-[12.5px]"
                      >
                        <div className="font-medium text-fg">
                          <KatexMarkdown content={fc.frontMd} />
                        </div>
                        <div className="border-t border-stroke/45 pt-1.5 text-fg-muted">
                          <KatexMarkdown content={fc.backMd} />
                        </div>
                      </div>
                    ))
                  )
                ) : null}

                {detailTab === "extras" ? (
                  detailData.homework.length === 0 && detailData.terms.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-fg-subtle">
                      暂无作业或专业词条
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {detailData.homework.length > 0 ? (
                        <div className="space-y-1.5">
                          <p className="text-[11.5px] font-semibold text-fg-subtle">历史作业</p>
                          {detailData.homework.map((hw) => (
                            <div
                              key={hw.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-surface px-3 py-2 text-[12.5px]"
                            >
                              <span className="truncate text-fg">{hw.title}</span>
                              <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] text-fg-muted">
                                {hw.status === "done" ? "已完成" : "待办"}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {detailData.terms.length > 0 ? (
                        <div className="space-y-1.5">
                          <p className="text-[11.5px] font-semibold text-fg-subtle">沉淀术语</p>
                          {detailData.terms.map((t) => (
                            <div
                              key={t.id}
                              className="rounded-xl border border-stroke/60 bg-surface px-3 py-2 text-[12.5px]"
                            >
                              <p className="font-medium text-fg">{t.canonicalTerm}</p>
                              {t.definitionMd ? (
                                <p className="mt-0.5 text-[11.5px] text-fg-muted">
                                  {t.definitionMd}
                                </p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )
                ) : null}
              </div>
            </div>
          ) : null}
        </Dialog>
      </div>
    </AppShell>
  );
}
