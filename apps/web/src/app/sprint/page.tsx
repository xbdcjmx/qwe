"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Flame,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { MasteryCheckCard } from "@/components/mastery-check-card";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import {
  createExamSprint,
  deleteExamSprint,
  errorMessage,
  fetchExamSprints,
  regenerateExamSprint,
  toggleExamSprintTask,
  typedCall,
  type ExamSprintDay,
  type ExamSprintOut,
  type ExamSprintTask,
  type ExamSprintWeakPoint,
} from "@/lib/api";
import type { Course, MasteryCheckOut } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MasteryTarget {
  key: string;
  taskId?: string;
  taskAlreadyDone?: boolean;
  conceptLabel: string;
  sourceProblemMd: string;
  courseId?: string | null;
  sessionId?: string | null;
}

const DAILY_MINUTES_OPTIONS = [45, 60, 90, 120] as const;
const TARGET_SCORE_OPTIONS = [80, 85, 90, 95] as const;
const QUICK_DAY_OFFSETS = [
  { days: 7, label: "7天后" },
  { days: 14, label: "14天后" },
  { days: 21, label: "21天后" },
  { days: 30, label: "30天后" },
] as const;

/** 新增daysiso。 */
function addDaysIso(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 处理todaylocaliso。 */
function todayLocalIso(): string {
  return addDaysIso(0);
}

/** 格式化dayshortlabel。 */
function formatDayShortLabel(iso: string, index: number): string {
  const today = todayLocalIso();
  const tomorrow = addDaysIso(1);
  if (iso === today) return "今天";
  if (iso === tomorrow) return "明天";
  const parts = iso.split("-");
  if (parts.length === 3) {
    return `${Number(parts[1])}/${Number(parts[2])}`;
  }
  return `第${index + 1}天`;
}

/** 处理phasebadgestyle。 */
function phaseBadgeStyle(phase: string): { short: string; className: string } {
  if (phase.includes("攻坚")) {
    return {
      short: "攻坚",
      className: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    };
  }
  if (phase.includes("保温")) {
    return {
      short: "保温",
      className: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    };
  }
  return {
    short: "强化",
    className: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
  };
}

/** 处理taskkindmeta。 */
function taskKindMeta(kind: ExamSprintTask["kind"]): {
  label: string;
  className: string;
  icon: typeof Sparkles;
} {
  switch (kind) {
    case "mastery":
    case "weakness":
      return {
        label: "学会了吗",
        className: "bg-orange-500/12 text-orange-600 dark:text-orange-400",
        icon: GraduationCap,
      };
    case "flashcard":
      return {
        label: "闪卡巩固",
        className: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
        icon: Layers,
      };
    case "homework":
      return {
        label: "作业清零",
        className: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
        icon: CheckCircle2,
      };
    default:
      return {
        label: "笔记核对",
        className: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
        icon: BookOpen,
      };
  }
}

/** 页面组件：渲染考试期末冲刺计划视图并管理页面交互状态。 */
export default function ExamSprintPage() {
  const [sprints, setSprints] = useState<ExamSprintOut[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSprintId, setSelectedSprintId] = useState<string | null>(null);
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(0);

  // Create form state (shared between empty state & create dialog)
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [formCourseId, setFormCourseId] = useState<string>("");
  const [formExamDate, setFormExamDate] = useState<string>(() => addDaysIso(14));
  const [formDailyMinutes, setFormDailyMinutes] = useState<number>(60);
  const [formTargetScore, setFormTargetScore] = useState<number>(90);
  const [formTitle, setFormTitle] = useState<string>("");
  const [creating, setCreating] = useState(false);

  // Action states
  const [togglingTaskId, setTogglingTaskId] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Inline 「学会了吗」 modal
  const [masteryTarget, setMasteryTarget] = useState<MasteryTarget | null>(null);

  // Floating auto-dismiss toast
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sprintRows, courseRows] = await Promise.all([
        fetchExamSprints(),
        typedCall<Course[]>("/courses"),
      ]);
      setSprints(sprintRows);
      setCourses(courseRows.filter((c) => !c.isArchived));
      setSelectedSprintId((prev) => {
        if (prev && sprintRows.some((s) => s.id === prev)) return prev;
        return sprintRows[0]?.id ?? null;
      });
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeSprint = useMemo(
    () => sprints.find((s) => s.id === selectedSprintId) ?? sprints[0] ?? null,
    [sprints, selectedSprintId],
  );

  // Sync default day selection to today (or Day 1) when switching sprints
  useEffect(() => {
    if (!activeSprint || activeSprint.days.length === 0) {
      setSelectedDayIdx(0);
      return;
    }
    const today = todayLocalIso();
    const todayIndex = activeSprint.days.findIndex((d) => d.date === today);
    setSelectedDayIdx(todayIndex >= 0 ? todayIndex : 0);
  }, [activeSprint?.id]);

  const activeDay: ExamSprintDay | null = useMemo(() => {
    if (!activeSprint || activeSprint.days.length === 0) return null;
    return activeSprint.days[selectedDayIdx] ?? activeSprint.days[0] ?? null;
  }, [activeSprint, selectedDayIdx]);

  const replaceSprintInList = useCallback((updated: ExamSprintOut) => {
    setSprints((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((s) => (s.id === updated.id ? updated : s));
    });
  }, []);

  /** 根据考试日期与目标课程创建新的考前冲刺计划。 */
  async function handleCreateSprint(e?: React.FormEvent) {
    e?.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createExamSprint({
        courseId: formCourseId || null,
        title: formTitle.trim() || undefined,
        examDate: formExamDate || addDaysIso(14),
        dailyMinutes: formDailyMinutes,
        targetScore: formTargetScore,
      });
      setSprints((prev) => [created, ...prev]);
      setSelectedSprintId(created.id);
      setSelectedDayIdx(0);
      setCreateDialogOpen(false);
      setFormTitle("");
      showToast(`已生成「${created.title}」，共 ${created.days.length} 天冲刺任务`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  /** 勾选或取消勾选冲刺计划中的单日复习任务并更新完成进度。 */
  async function handleToggleTask(taskId: string, nextDone: boolean) {
    if (!activeSprint || togglingTaskId) return;
    setTogglingTaskId(taskId);
    setError(null);
    try {
      const updated = await toggleExamSprintTask(activeSprint.id, taskId, nextDone);
      replaceSprintInList(updated);
      if (nextDone) {
        showToast("任务已打卡，备考就绪度已更新");
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setTogglingTaskId(null);
    }
  }

  /** 基于最新薄弱点与剩余天数重新生成当前冲刺计划任务排期。 */
  async function handleRegenerate() {
    if (!activeSprint || regenerating) return;
    setRegenerating(true);
    setError(null);
    try {
      const updated = await regenerateExamSprint(activeSprint.id);
      replaceSprintInList(updated);
      showToast("已按最新薄弱点与闪卡进度重排，已完成打卡均已保留");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setRegenerating(false);
    }
  }

  /** 确认删除指定考前冲刺计划并切换至其余活跃计划。 */
  async function handleDeleteSprint() {
    if (!activeSprint || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteExamSprint(activeSprint.id);
      const remaining = sprints.filter((s) => s.id !== activeSprint.id);
      setSprints(remaining);
      setSelectedSprintId(remaining[0]?.id ?? null);
      setDeleteDialogOpen(false);
      showToast("已删除该期末冲刺计划");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setDeleting(false);
    }
  }

  /** 针对选中的冲刺复习任务打开变式自测弹窗检验掌握度。 */
  function openMasteryForTask(task: ExamSprintTask) {
    setMasteryTarget({
      key: `task-${task.id}-${Date.now()}`,
      taskId: task.id,
      taskAlreadyDone: task.done,
      conceptLabel: task.conceptLabel || task.title,
      sourceProblemMd:
        task.sourceProblemMd ||
        `针对考点「${task.conceptLabel || task.title}」，独立写出推导步骤与关键结论。`,
      courseId: task.courseId ?? activeSprint?.courseId ?? null,
      sessionId: task.sessionId ?? null,
    });
  }

  /** 针对选中的薄弱知识点打开变式自测弹窗进行强化训练。 */
  function openMasteryForWeakPoint(wp: ExamSprintWeakPoint) {
    setMasteryTarget({
      key: `weak-${wp.concept}-${Date.now()}`,
      conceptLabel: wp.concept,
      sourceProblemMd: `高频薄弱点「${wp.concept}」（${wp.recommendedAction || "独立完成同构变式检验"}）。请隐藏提示独立完成推导与计算。`,
      courseId: wp.courseId ?? activeSprint?.courseId ?? null,
      sessionId: null,
    });
  }

  /** 变式自测提交完成后刷新冲刺详情与掌握度数据。 */
  async function handleMasteryCompleted(target: MasteryTarget, result: MasteryCheckOut) {
    if (result.status === "mastered") {
      if (target.taskId && !target.taskAlreadyDone && activeSprint) {
        try {
          const updated = await toggleExamSprintTask(activeSprint.id, target.taskId, true);
          replaceSprintInList(updated);
          showToast("「学会了吗」独立检验通过！已自动打卡该冲刺任务");
          return;
        } catch {
          // Fall through to generic success toast
        }
      }
      showToast("「学会了吗」独立检验通过！薄弱点画像已同步更新");
    } else {
      showToast("暂未完全掌握，已自动记入薄弱点画像与闪卡队列");
    }
  }

  /** 渲染新建考前冲刺计划的表单区域（课程、考试日期与冲刺目标）。 */
  function renderCreateForm(inDialog: boolean) {
    return (
      <form onSubmit={(e) => void handleCreateSprint(e)} className="space-y-4">
        {/* 1. 冲刺科目 */}
        <div>
          <label className="mb-2 block text-[12.5px] font-semibold text-fg">
            选择冲刺科目
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="sprint-course-pill-all"
              onClick={() => setFormCourseId("")}
              className={cn(
                "pressable min-h-[34px] rounded-full px-3.5 text-[12.5px] font-medium transition",
                formCourseId === ""
                  ? "bg-primary text-white shadow-xs"
                  : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg",
              )}
            >
              全科冲刺
            </button>
            {courses.map((course) => (
              <button
                key={course.id}
                type="button"
                data-testid={`sprint-course-pill-${course.id}`}
                onClick={() => setFormCourseId(course.id)}
                className={cn(
                  "pressable min-h-[34px] max-w-full truncate rounded-full px-3.5 text-[12.5px] font-medium transition",
                  formCourseId === course.id
                    ? "bg-primary text-white shadow-xs"
                    : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg",
                )}
              >
                {course.name}
              </button>
            ))}
          </div>
        </div>

        {/* 2. 考试日期 */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <label
              htmlFor={inDialog ? "sprint-date-dialog" : "sprint-date-inline"}
              className="text-[12.5px] font-semibold text-fg"
            >
              考试日期
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DAY_OFFSETS.map((item) => {
                const targetIso = addDaysIso(item.days);
                const selected = formExamDate === targetIso;
                return (
                  <button
                    key={item.days}
                    type="button"
                    onClick={() => setFormExamDate(targetIso)}
                    className={cn(
                      "pressable min-h-[28px] rounded-full px-2.5 text-[11px] font-medium transition",
                      selected
                        ? "bg-orange-500/18 text-orange-700 dark:text-orange-300"
                        : "bg-surface-muted text-fg-subtle hover:text-fg",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="relative">
            <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
            <input
              id={inDialog ? "sprint-date-dialog" : "sprint-date-inline"}
              data-testid="sprint-exam-date-input"
              type="date"
              min={todayLocalIso()}
              value={formExamDate}
              onChange={(e) => setFormExamDate(e.target.value)}
              className="w-full min-h-[42px] rounded-2xl border border-stroke/80 bg-surface pl-9 pr-3.5 text-[13.5px] text-fg outline-none focus:border-primary"
              required
            />
          </div>
        </div>

        {/* 3. 每日投入 & 目标分数 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span className="mb-2 block text-[12.5px] font-semibold text-fg">
              每日可用时长
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {DAILY_MINUTES_OPTIONS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setFormDailyMinutes(mins)}
                  className={cn(
                    "pressable min-h-[36px] rounded-xl text-[12px] font-medium transition",
                    formDailyMinutes === mins
                      ? "bg-primary text-white shadow-xs"
                      : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg",
                  )}
                >
                  {mins}分
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-2 block text-[12.5px] font-semibold text-fg">
              目标分数
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {TARGET_SCORE_OPTIONS.map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => setFormTargetScore(score)}
                  className={cn(
                    "pressable min-h-[36px] rounded-xl text-[12px] font-medium transition",
                    formTargetScore === score
                      ? "bg-primary text-white shadow-xs"
                      : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg",
                  )}
                >
                  {score}分
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4. 可选计划名称 */}
        <div>
          <label
            htmlFor={inDialog ? "sprint-title-dialog" : "sprint-title-inline"}
            className="mb-1.5 block text-[12.5px] font-semibold text-fg"
          >
            冲刺标题（选填）
          </label>
          <input
            id={inDialog ? "sprint-title-dialog" : "sprint-title-inline"}
            data-testid="sprint-title-input"
            type="text"
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder="留空则按科目自动命名，例如：高等数学期末冲刺"
            className="w-full min-h-[42px] rounded-2xl border border-stroke/80 bg-surface px-3.5 text-[13.5px] text-fg outline-none focus:border-primary"
          />
        </div>

        <button
          type="submit"
          data-testid="sprint-create-submit"
          disabled={creating}
          className="liquid-glass-primary pressable inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[14px] font-semibold disabled:opacity-60"
        >
          {creating ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Flame className="h-4 w-4" />
          )}
          <span>{creating ? "正在结合薄弱点排程…" : "一键生成期末冲刺计划"}</span>
        </button>
      </form>
    );
  }

  return (
    <AppShell
      active="review"
      title="期末冲刺"
      mobileBack={{ href: "/tools", label: "工具" }}
    >
      <div className="page-focus space-y-4 pb-8">
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />

        {loading ? (
          <div className="liquid-glass-card flex items-center justify-center gap-2.5 py-14 text-[13px] text-fg-subtle">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>正在加载期末冲刺计划与薄弱点数据…</span>
          </div>
        ) : !activeSprint ? (
          /* ===================== 空状态：首屏直接可创建 ===================== */
          <div className="space-y-4">
            <section
              data-testid="sprint-empty-hero"
              className="liquid-glass-card relative overflow-hidden p-5"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/12 text-orange-600 dark:text-orange-400">
                  <Flame className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16.5px] font-bold tracking-tight text-fg">
                    开启你的期末冲刺计划
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg-subtle">
                    自动读取你的课堂疑问点、到期 SM-2 闪卡、待交作业与低置信度笔记，按「薄弱点攻坚 → 全真强化 → 考前保温」倒排每日清单，并自动同步考试倒计时提醒。
                  </p>
                </div>
              </div>

              <div className="mt-5 border-t border-stroke/50 pt-4">
                {renderCreateForm(false)}
              </div>
            </section>
          </div>
        ) : (
          /* ===================== 冲刺主视图 ===================== */
          <div className="space-y-4">
            {/* 1. 顶部冲刺计划切换条 + 新建入口（平衡对齐，带右侧渐隐） */}
            <div className="flex items-center justify-between gap-2">
              <ScrollFadeStrip className="min-w-0 flex-1" innerClassName="gap-2 py-0.5" fadeRightPx={30}>
                {sprints.map((item) => {
                  const selected = item.id === activeSprint.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`sprint-switch-${item.id}`}
                      onClick={() => setSelectedSprintId(item.id)}
                      className={cn(
                        "pressable inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition",
                        selected
                          ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                          : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg",
                      )}
                    >
                      <span className="max-w-[136px] truncate">{item.courseName}</span>
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums",
                          selected
                            ? "bg-white/20 text-white"
                            : "bg-surface-muted text-fg-subtle",
                        )}
                      >
                        {item.daysLeft === 0 ? "今日" : `${item.daysLeft}天`}
                      </span>
                    </button>
                  );
                })}
              </ScrollFadeStrip>
              <button
                type="button"
                data-testid="sprint-new-btn"
                onClick={() => setCreateDialogOpen(true)}
                className="pressable inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-3 text-[12px] font-semibold text-primary hover:bg-primary/14 dark:bg-primary/18"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建冲刺</span>
              </button>
            </div>

            {/* 2. 考试倒计时 + 备考就绪度 Hero 卡 */}
            <section
              data-testid="sprint-hero-card"
              className="liquid-glass-card relative overflow-hidden p-4 sm:p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-orange-600 dark:text-orange-400">
                      <Flame className="h-3 w-3" />
                      <span>{activeSprint.courseName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-fg-subtle">
                      <Target className="h-3 w-3" />
                      <span>目标 {activeSprint.targetScore} 分</span>
                    </span>
                  </div>
                  <h2 className="mt-2 truncate text-[17px] font-bold tracking-tight text-fg">
                    {activeSprint.title}
                  </h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-fg-subtle">
                    <span>考试日 {activeSprint.examDate}</span>
                    <span>·</span>
                    <span>每日约 {activeSprint.dailyMinutes} 分钟</span>
                  </p>
                </div>

                {/* 倒计时徽章 */}
                <div
                  data-testid="sprint-countdown-badge"
                  className={cn(
                    "flex shrink-0 flex-col items-center justify-center rounded-2xl px-3.5 py-2.5 text-center",
                    activeSprint.daysLeft <= 7
                      ? "bg-orange-500/12 text-orange-600 dark:text-orange-400"
                      : "bg-primary/10 text-primary",
                  )}
                >
                  <span className="text-[10.5px] font-medium opacity-85">
                    {activeSprint.daysLeft === 0 ? "考前冲刺" : "距考试还有"}
                  </span>
                  <div className="mt-0.5 flex items-baseline gap-0.5">
                    <span className="text-[24px] font-bold leading-none tabular-nums">
                      {activeSprint.daysLeft === 0 ? "今" : activeSprint.daysLeft}
                    </span>
                    <span className="text-[11px] font-semibold">
                      {activeSprint.daysLeft === 0 ? "日开考" : "天"}
                    </span>
                  </div>
                </div>
              </div>

              {/* 备考就绪度进度条 */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-fg-muted">综合备考就绪度</span>
                  <span
                    data-testid="sprint-readiness-score"
                    className="font-semibold tabular-nums text-primary"
                  >
                    {activeSprint.readinessScore}%
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-muted dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-primary to-sky-500 transition-all duration-300 dark:from-blue-500 dark:to-sky-400"
                    style={{ width: `${Math.max(4, Math.min(100, activeSprint.readinessScore))}%` }}
                  />
                </div>
              </div>

              {/* 3 个紧凑关键指标 */}
              <div className="mt-3.5 grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-surface-muted/75 px-3 py-2 text-center dark:bg-surface-muted/90 dark:ring-1 dark:ring-white/10">
                  <div
                    data-testid="sprint-progress-fraction"
                    className="text-[15px] font-bold tabular-nums text-fg"
                  >
                    {activeSprint.completedTasks}/{activeSprint.totalTasks}
                  </div>
                  <div className="mt-0.5 text-[11px] text-fg-muted">已完成任务</div>
                </div>
                <div className="rounded-2xl bg-surface-muted/75 px-3 py-2 text-center dark:bg-surface-muted/90 dark:ring-1 dark:ring-white/10">
                  <div className="text-[15px] font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {activeSprint.highPriorityWeakCount}
                  </div>
                  <div className="mt-0.5 text-[11px] text-fg-muted">高危薄弱点</div>
                </div>
                <div className="rounded-2xl bg-surface-muted/75 px-3 py-2 text-center dark:bg-surface-muted/90 dark:ring-1 dark:ring-white/10">
                  <div className="text-[15px] font-bold tabular-nums text-violet-600 dark:text-violet-400">
                    {activeSprint.dueFlashcards}
                  </div>
                  <div className="mt-0.5 text-[11px] text-fg-muted">到期闪卡</div>
                </div>
              </div>

              {/* 快捷操作行 */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-stroke/50 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="sprint-regenerate-btn"
                    disabled={regenerating}
                    onClick={() => void handleRegenerate()}
                    className="pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-stroke/80 bg-surface px-3 text-[12px] font-medium text-fg hover:bg-surface-muted disabled:opacity-50"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", regenerating && "animate-spin")} />
                    <span>{regenerating ? "重排中…" : "按最新学情重排"}</span>
                  </button>
                  <Link
                    href="/settings/reminders"
                    className="pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-stroke/80 bg-surface px-3 text-[12px] font-medium text-fg-muted hover:text-fg"
                  >
                    <BellRing className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span>倒计时提醒</span>
                  </Link>
                </div>
                <button
                  type="button"
                  data-testid="sprint-delete-btn"
                  aria-label="删除当前冲刺计划"
                  onClick={() => setDeleteDialogOpen(true)}
                  className="pressable inline-flex h-[34px] w-[34px] items-center justify-center rounded-full text-fg-subtle hover:bg-rose-500/12 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </section>

            {/* 3. 逐日冲刺日程条 */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <h3 className="text-[14px] font-semibold text-fg">逐日冲刺日程</h3>
                <span className="text-[11.5px] text-fg-subtle">
                  共 {activeSprint.days.length} 天排程
                </span>
              </div>

              <ScrollFadeStrip
                testId="sprint-day-pills"
                innerClassName="items-stretch gap-2 pb-1"
                fadeRightPx={36}
              >
                {activeSprint.days.map((day, idx) => {
                  const isSelected = idx === selectedDayIdx;
                  const doneCount = day.tasks.filter((t) => t.done).length;
                  const allDone = day.tasks.length > 0 && doneCount === day.tasks.length;
                  const badge = phaseBadgeStyle(day.phase);
                  return (
                    <button
                      key={`${day.date}-${day.dayIndex}`}
                      type="button"
                      data-testid={`sprint-day-pill-${day.dayIndex}`}
                      onClick={() => setSelectedDayIdx(idx)}
                      className={cn(
                        "pressable flex min-w-[84px] shrink-0 flex-col items-start rounded-2xl border px-3 py-2.5 text-left transition",
                        isSelected
                          ? "border-primary bg-primary text-white shadow-sm dark:border-blue-500 dark:bg-blue-600"
                          : "border-stroke/70 bg-surface text-fg hover:border-primary/40 dark:border-white/10",
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span
                          className={cn(
                            "text-[11px] font-medium",
                            isSelected ? "text-white/85" : "text-fg-subtle",
                          )}
                        >
                          D{day.dayIndex}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-[1px] text-[10px] font-semibold",
                            isSelected ? "bg-white/20 text-white" : badge.className,
                          )}
                        >
                          {badge.short}
                        </span>
                      </div>
                      <span className="mt-1 text-[13px] font-semibold">
                        {formatDayShortLabel(day.date, idx)}
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 text-[10.5px] tabular-nums",
                          isSelected
                            ? "text-white/85"
                            : allDone
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-fg-subtle",
                        )}
                      >
                        {allDone ? "已完成 ✓" : `${doneCount}/${day.tasks.length} 项`}
                      </span>
                    </button>
                  );
                })}
              </ScrollFadeStrip>
            </section>

            {/* 4. 当日冲刺任务清单 */}
            {activeDay ? (
              <section
                data-testid="sprint-day-tasks"
                className="liquid-glass-card space-y-3 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke/50 pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[14.5px] font-bold text-fg">
                        Day {activeDay.dayIndex} · {activeDay.phase}
                      </span>
                      <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-fg-subtle">
                        {activeDay.date}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-fg-subtle">
                      {activeDay.focusLabel}
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary">
                    <Clock className="h-3.5 w-3.5" />
                    <span>约 {activeDay.estimatedMinutes} 分钟</span>
                  </span>
                </div>

                <div className="space-y-2.5">
                  {activeDay.tasks.map((task) => {
                    const meta = taskKindMeta(task.kind);
                    const KindIcon = meta.icon;
                    const busy = togglingTaskId === task.id;
                    const hasMastery = Boolean(task.sourceProblemMd);

                    return (
                      <div
                        key={task.id}
                        data-testid={`sprint-task-row-${task.id}`}
                        className={cn(
                          "rounded-2xl border p-3.5 transition",
                          task.done
                            ? "border-emerald-500/25 bg-emerald-500/6"
                            : "border-stroke/65 bg-surface/95",
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            data-testid={`sprint-task-toggle-${task.id}`}
                            aria-label={task.done ? "取消完成" : "标记完成"}
                            disabled={busy}
                            onClick={() => void handleToggleTask(task.id, !task.done)}
                            className={cn(
                              "pressable mt-0.5 inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border transition",
                              task.done
                                ? "border-emerald-500 bg-emerald-500 text-white"
                                : "border-stroke bg-surface text-transparent hover:border-primary",
                            )}
                          >
                            {busy ? (
                              <Loader2 className="h-4 w-4 animate-spin text-primary" />
                            ) : (
                              <Check className="h-4 w-4" strokeWidth={2.5} />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                                  meta.className,
                                )}
                              >
                                <KindIcon className="h-3 w-3" />
                                <span>{meta.label}</span>
                              </span>
                              <span className="text-[11px] text-fg-subtle tabular-nums">
                                ~{task.estimatedMin} 分钟
                              </span>
                            </div>

                            <h4
                              className={cn(
                                "mt-1.5 text-[13.5px] font-semibold leading-snug",
                                task.done
                                  ? "text-fg-subtle line-through"
                                  : "text-fg",
                              )}
                            >
                              {task.title}
                            </h4>
                            <p className="mt-0.5 text-[12px] leading-relaxed text-fg-subtle">
                              {task.subtitle}
                            </p>

                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              {hasMastery ? (
                                <button
                                  type="button"
                                  data-testid={`sprint-task-mastery-${task.id}`}
                                  onClick={() => openMasteryForTask(task)}
                                  className="pressable inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-orange-500/12 px-3 text-[12px] font-semibold text-orange-600 hover:bg-orange-500/18 dark:text-orange-400"
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                  <span>测一题</span>
                                </button>
                              ) : null}

                              <Link
                                href={task.route}
                                className="pressable inline-flex min-h-[32px] items-center gap-1 rounded-full border border-stroke/70 bg-surface px-3 text-[12px] font-medium text-fg-muted hover:text-fg"
                              >
                                <span>{hasMastery ? "打开原页面" : "去完成"}</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 5. 高频薄弱点直击区 */}
            <section
              data-testid="sprint-weakness-section"
              className="liquid-glass-card space-y-3 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-[14px] font-bold text-fg">薄弱点直击清单</h3>
                    <p className="text-[11px] text-fg-subtle">
                      基于课堂疑问、错步纠正与独立检验历史自动排序
                    </p>
                  </div>
                </div>
                <Link
                  href="/analytics"
                  className="pressable inline-flex min-h-[32px] shrink-0 items-center gap-0.5 rounded-full px-2.5 text-[12px] font-medium text-primary hover:bg-primary/8"
                >
                  <span>学情全景</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {activeSprint.weakPoints.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stroke/70 bg-surface-muted/40 px-4 py-5 text-center text-[12.5px] text-fg-subtle">
                  当前暂未检测到高风险薄弱点，按每日排程稳步巩固闪卡与核心推导即可。
                </div>
              ) : (
                <div className="space-y-2">
                  {activeSprint.weakPoints.map((wp, idx) => (
                    <div
                      key={`${wp.concept}-${idx}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-stroke/60 bg-surface/90 px-3.5 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-fg">
                            {wp.concept}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              wp.priority === "high"
                                ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                                : "bg-amber-500/12 text-amber-700 dark:text-amber-300",
                            )}
                          >
                            {wp.priority === "high" ? "高风险" : "待巩固"} · {wp.severityScore}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">
                          疑问 {wp.doubtCount} · 纠错 {wp.correctionCount} · 未掌握{" "}
                          {wp.masteryFailCount}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid={`sprint-weak-mastery-${idx}`}
                        onClick={() => openMasteryForWeakPoint(wp)}
                        className="pressable inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full bg-primary/10 px-3 text-[12px] font-semibold text-primary hover:bg-primary/14"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>测一题</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* 新建冲刺计划底部抽屉 */}
      <Dialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        placement="bottom"
        testId="sprint-create-dialog"
        title="新建期末冲刺计划"
        description="选择科目与考试日期，自动汇总薄弱点、到期闪卡与待交作业排程"
      >
        <div className="pt-4">{renderCreateForm(true)}</div>
      </Dialog>

      {/* 内嵌「学会了吗」独立掌握检验弹窗 */}
      <Dialog
        open={Boolean(masteryTarget)}
        onClose={() => setMasteryTarget(null)}
        placement="bottom"
        testId="sprint-mastery-dialog"
        title="「学会了吗」独立检验"
        description={
          masteryTarget
            ? `考点：${masteryTarget.conceptLabel} · 通过后自动打卡对应冲刺任务`
            : undefined
        }
      >
        {masteryTarget ? (
          <div className="pt-3">
            <MasteryCheckCard
              key={masteryTarget.key}
              sourceProblemMd={masteryTarget.sourceProblemMd}
              conceptLabel={masteryTarget.conceptLabel}
              courseId={masteryTarget.courseId}
              sessionId={masteryTarget.sessionId}
              onCompleted={(res) => void handleMasteryCompleted(masteryTarget, res)}
            />
          </div>
        ) : null}
      </Dialog>

      {/* 删除冲刺计划二次确认弹窗 */}
      <ConfirmDialog
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        title="删除期末冲刺计划？"
        consequence={`将移除「${activeSprint?.title ?? ""}」的每日打卡进度，不会影响你的课程笔记、闪卡或薄弱点画像。`}
        keepLabel="保留冲刺计划"
        destructiveLabel="确认删除计划"
        busy={deleting}
        onConfirm={handleDeleteSprint}
      />

      {/* 底部自动消失轻提示 */}
      {toast ? (
        <div
          role="status"
          data-testid="sprint-toast"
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
