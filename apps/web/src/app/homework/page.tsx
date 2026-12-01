"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { errorMessage, typedCall } from "@/lib/api";
import { accountStorageKey } from "@/lib/auth-session";
import { dedupeRealCourseNames, isHomeworkContainerSession } from "@/lib/course-filters";
import { PENDING_AGENT_SHARE_KEY } from "@/lib/native-capabilities";
import { buildSessionLink } from "@/lib/session-link";
import type { ClassEventOut, Course, SessionSummary } from "@/lib/types";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

/** 格式化ms。 */
function formatMs(ms?: number | null): string {
  if (ms === null || ms === undefined || ms < 0) return "00:00";
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** 格式化截止日期标签与状态色 */
function formatDueBadge(dueAt?: string | null, done?: boolean) {
  if (!dueAt) return null;
  const parsed = new Date(dueAt.includes("T") ? dueAt : `${dueAt}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dueDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((dueDay - todayStart) / 86_400_000);
  const mmdd = `${parsed.getMonth() + 1}/${parsed.getDate()}`;
  if (done) {
    return { label: `截止 ${mmdd}`, cls: "bg-surface-muted text-fg-subtle" };
  }
  if (diffDays < 0) {
    return { label: `已逾期 ${Math.abs(diffDays)} 天 (${mmdd})`, cls: "bg-rose-500/12 text-rose-600 dark:text-rose-400" };
  }
  if (diffDays === 0) {
    return { label: "今日截止", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
  }
  if (diffDays <= 2) {
    return { label: `${diffDays} 天后截止 (${mmdd})`, cls: "bg-amber-500/12 text-amber-700 dark:text-amber-300" };
  }
  return { label: `${mmdd} 截止`, cls: "bg-sky-500/12 text-sky-700 dark:text-sky-300" };
}

/** 将 ISO 时间字符串转换为日期输入框所需的 YYYY-MM-DD 格式。 */
function toDateInputValue(dueAt?: string | null): string {
  if (!dueAt) return "";
  const match = dueAt.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const d = new Date(dueAt);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 页面组件：渲染作业视图并管理页面交互状态。 */
export default function HomeworkPage() {
  const router = useRouter();
  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const [list, setList] = useState<ClassEventOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"pending" | "done" | "all">("pending");
  const [courseFilter, setCourseFilter] = useState<string>("all");
  const [showAdd, setShowAdd] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newCourseName, setNewCourseName] = useState("");
  const [newDueDate, setNewDueDate] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ClassEventOut | null>(null);

  // 行内编辑
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // 完成/撤销轻提示
  const [undoToast, setUndoToast] = useState<{
    message: string;
    itemId: string;
    prevStatus: "open" | "answered" | "done";
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await typedCall<ClassEventOut[]>("/homework?status=all");
      setList(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!undoToast) return;
    const timer = window.setTimeout(() => setUndoToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [undoToast]);

  const realCourseNames = useMemo(() => {
    const names = [
      ...(coursesQuery.data ?? []).map((c: Course) => c.name),
      ...list.map((item) => item.courseName),
    ];
    return dedupeRealCourseNames(names);
  }, [list, coursesQuery.data]);

  const filteredList = useMemo(() => {
    return list.filter((item) => {
      if (statusFilter === "pending" && item.status === "done") return false;
      if (statusFilter === "done" && item.status !== "done") return false;
      if (courseFilter !== "all" && item.courseName !== courseFilter) return false;
      return true;
    });
  }, [list, statusFilter, courseFilter]);

  /** 切换作业任务的完成/未完成状态，并弹出带撤销功能的反馈条。 */
  async function toggleStatus(item: ClassEventOut, showUndo = true) {
    const prevStatus: "open" | "answered" | "done" =
      item.status === "done" ? "done" : item.status === "answered" ? "answered" : "open";
    const nextStatus: "open" | "done" = prevStatus === "done" ? "open" : "done";
    try {
      const updated = await typedCall<ClassEventOut>(`/events/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setList((prev) => prev.map((hw) => (hw.id === item.id ? updated : hw)));
      if (showUndo) {
        setUndoToast({
          message: nextStatus === "done" ? "已标记完成，移入「已完成」列表" : "已恢复为待完成",
          itemId: item.id,
          prevStatus,
        });
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 撤销刚刚执行的作业状态切换并恢复服务端原状态。 */
  async function handleUndoToggle() {
    if (!undoToast) return;
    const { itemId, prevStatus } = undoToast;
    setUndoToast(null);
    try {
      const updated = await typedCall<ClassEventOut>(`/events/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: prevStatus }),
      });
      setList((prev) => prev.map((hw) => (hw.id === itemId ? updated : hw)));
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 进入单条作业的编辑弹窗并填充原有标题、课程与截止时间。 */
  function startEdit(hw: ClassEventOut) {
    setEditingId(hw.id);
    setEditContent(hw.promptMd || hw.title);
    setEditDueDate(toDateInputValue(hw.dueAt));
  }

  /** 保存修改后的作业详情并刷新作业清单。 */
  async function handleSaveEdit(hwId: string) {
    const trimmed = editContent.trim();
    if (!trimmed || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      const updated = await typedCall<ClassEventOut>(`/events/${hwId}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: trimmed.slice(0, 60),
          promptMd: trimmed,
          dueAt: editDueDate ? `${editDueDate}T23:59:00` : undefined,
        }),
      });
      setList((prev) => prev.map((hw) => (hw.id === hwId ? updated : hw)));
      setEditingId(null);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingEdit(false);
    }
  }

  /** 携带当前作业题干一键跳转至苏格拉底辅导模式获取启发式提示。 */
  function handleAskSocraticTutor(hw: ClassEventOut) {
    const courseLabel = hw.courseName && hw.courseName !== "日常作业" ? `【${hw.courseName}】` : "";
    const prompt = `请用启发式（苏格拉底引导）帮我一步步分析这道${courseLabel}作业，先不要直接给最终答案，先帮我梳理核心思路和第一步突破口：\n\n${hw.promptMd || hw.title}`;
    try {
      sessionStorage.setItem(
        accountStorageKey(PENDING_AGENT_SHARE_KEY),
        JSON.stringify({
          attachments: [],
          prompt,
          tutorMode: "socratic",
          createdAt: Date.now(),
        }),
      );
    } catch {
      /* ignore */
    }
    router.push("/agent?from=homework&tutor=socratic");
  }

  /** 确认删除指定作业条目并从当前列表中移除。 */
  async function confirmDeleteHomework() {
    if (!deleteTarget) return;
    await typedCall(`/events/${deleteTarget.id}`, { method: "DELETE" });
    setList((prev) => prev.filter((hw) => hw.id !== deleteTarget.id));
  }

  /** 新建一条手动作业任务并关联所属课程与截止日期。 */
  async function handleAddHomework(e: React.FormEvent) {
    e.preventDefault();
    const text = newContent.trim();
    if (!text || creating) return;
    setCreating(true);
    setError(null);
    try {
      const allSessions = (sessionsQuery.data ?? []).filter(
        (s: SessionSummary) =>
          s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes",
      );
      const explicitCourse = newCourseName.trim();
      let sessionId: string | undefined;

      if (explicitCourse) {
        // 优先挂到同名真实课程的已有课堂；若没有则新建该课程下的作业簿（绝不拼出“xxx · 随堂作业”作为课程名）
        const matched = allSessions.find(
          (s) => s.courseName.trim().toLowerCase() === explicitCourse.toLowerCase(),
        );
        if (matched) {
          sessionId = matched.id;
        } else {
          const createdSession = await typedCall<SessionSummary>("/sessions", {
            method: "POST",
            body: JSON.stringify({
              courseName: explicitCourse,
              title: `${explicitCourse} · 课后作业`,
              deviceOrigin: "phone",
            }),
          });
          sessionId = createdSession.id;
        }
      } else {
        // 未选课程时复用专用「日常作业」容器，绝不乱挂到无关课堂
        const bucket = allSessions.find(
          (s) => s.courseName === "日常作业" || isHomeworkContainerSession(s),
        );
        if (bucket) {
          sessionId = bucket.id;
        } else {
          const createdSession = await typedCall<SessionSummary>("/sessions", {
            method: "POST",
            body: JSON.stringify({
              courseName: "日常作业",
              title: "日常作业本",
              deviceOrigin: "phone",
            }),
          });
          sessionId = createdSession.id;
        }
      }

      const created = await typedCall<ClassEventOut>(`/sessions/${sessionId}/events`, {
        method: "POST",
        body: JSON.stringify({
          eventType: "homework",
          title: text.slice(0, 60),
          promptMd: text,
          dueAt: newDueDate ? `${newDueDate}T23:59:00` : null,
          atMs: 0,
        }),
      });
      setList((prev) => [created, ...prev]);
      setNewContent("");
      setNewDueDate("");
      setShowAdd(false);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell
      active="homework"
      title="随堂作业"
      mobileBack={{ href: "/", label: "首页" }}
    >
      <div className="page-focus space-y-4 pb-10">
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />

        {showAdd ? (
          <form onSubmit={(e) => void handleAddHomework(e)} className="liquid-glass-card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="heading-section">新建作业待办</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="text-[12px] text-fg-subtle hover:text-fg"
              >
                收起
              </button>
            </div>

            {realCourseNames.length > 0 ? (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setNewCourseName("")}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${
                    !newCourseName
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg"
                  }`}
                >
                  不限课程
                </button>
                {realCourseNames.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewCourseName(c)}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${
                      newCourseName === c
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={newCourseName}
                onChange={(e) => setNewCourseName(e.target.value)}
                placeholder="所属课程（选填，留空记入日常作业）"
                list="homework-courses-datalist"
                className="input-base"
              />
              <label className="flex items-center gap-2 rounded-xl border border-stroke bg-surface px-3 py-1.5 text-[12px] text-fg-muted">
                <CalendarClock className="h-4 w-4 shrink-0 text-fg-subtle" />
                <span className="shrink-0">截止</span>
                <input
                  type="date"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none"
                />
              </label>
            </div>
            <datalist id="homework-courses-datalist">
              {realCourseNames.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <textarea
              rows={2}
              required
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="输入作业内容、教材页码或公式题目（支持 LaTeX）…"
              className="input-base min-h-[76px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={creating || !newContent.trim()}
                className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
              >
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>保存作业</span>
              </button>
            </div>
          </form>
        ) : null}

        {/* 筛选控制器与新增操作统一对齐在主列内 */}
        <div className="liquid-glass-card space-y-3 p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 rounded-full bg-surface-muted/80 p-1 text-[12.5px] dark:bg-white/10">
              <button
                type="button"
                onClick={() => setStatusFilter("pending")}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  statusFilter === "pending"
                    ? "liquid-glass-primary"
                    : "text-fg-subtle hover:text-fg"
                }`}
              >
                待完成
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter("done")}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  statusFilter === "done"
                    ? "liquid-glass-primary"
                    : "text-fg-subtle hover:text-fg"
                }`}
              >
                已完成
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  statusFilter === "all"
                    ? "liquid-glass-primary"
                    : "text-fg-subtle hover:text-fg"
                }`}
              >
                全部
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="liquid-glass-primary inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加作业</span>
            </button>
          </div>

          {realCourseNames.length > 0 ? (
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pt-0.5">
              <button
                type="button"
                onClick={() => setCourseFilter("all")}
                className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                  courseFilter === "all"
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg"
                }`}
              >
                全部课程
              </button>
              {realCourseNames.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCourseFilter(c)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                    courseFilter === c
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* 作业列表 */}
        {loading ? (
          <div className="flex items-center justify-center py-12 text-[12px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在读取作业清单…
          </div>
        ) : filteredList.length === 0 ? (
          <div className="liquid-glass-card rounded-2xl p-10 text-center text-fg-subtle">
            <CheckCircle2 className="mx-auto h-8 w-8 text-success" />
            <p className="mt-2 text-[14px] font-medium text-fg">
              {statusFilter === "done" ? "暂无已完成作业" : "暂无作业待办"}
            </p>
            <p className="mt-1 text-[12px]">
              点击右上角「添加作业」，或在课堂录音中随时自动提取随堂作业。
            </p>
          </div>
        ) : (
          <div className="liquid-glass-card rounded-2xl p-4">
            <ul className="divide-y divide-stroke/40">
              {filteredList.map((hw) => {
                const dueBadge = formatDueBadge(hw.dueAt, hw.status === "done");
                const isEditing = editingId === hw.id;
                return (
                  <li key={hw.id} className="flex items-start gap-3 py-3.5 first:pt-1 last:pb-1">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={hw.status === "done"}
                      aria-label={hw.status === "done" ? "标记为待完成" : "标记为已完成"}
                      onClick={() => void toggleStatus(hw)}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                        hw.status === "done"
                          ? "border-primary bg-primary text-white"
                          : "border-stroke-strong bg-surface hover:border-primary"
                      }`}
                    >
                      {hw.status === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : null}
                    </button>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="space-y-2">
                          <textarea
                            rows={2}
                            value={editContent}
                            onChange={(e) => setEditContent(e.target.value)}
                            className="input-base w-full"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 rounded-lg border border-stroke bg-surface px-2.5 py-1 text-[11.5px] text-fg-muted">
                              <CalendarClock className="h-3.5 w-3.5 text-fg-subtle" />
                              <input
                                type="date"
                                value={editDueDate}
                                onChange={(e) => setEditDueDate(e.target.value)}
                                className="bg-transparent text-fg outline-none"
                              />
                            </label>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="btn-secondary !min-h-[30px] !px-2.5 !py-1 !text-[11.5px]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={savingEdit || !editContent.trim()}
                                onClick={() => void handleSaveEdit(hw.id)}
                                className="liquid-glass-primary rounded-lg px-3 py-1 text-[11.5px] font-medium disabled:opacity-50"
                              >
                                {savingEdit ? "保存中…" : "保存"}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div
                            className={`text-[13.5px] leading-relaxed ${
                              hw.status === "done" ? "line-through text-fg-subtle" : "text-fg"
                            }`}
                          >
                            <KatexMarkdown content={hw.promptMd || hw.title} compact />
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle">
                            {hw.courseName && hw.courseName !== "日常作业" ? (
                              <span className="rounded-md bg-surface-muted px-2 py-0.5 font-medium text-fg">
                                {hw.courseName}
                              </span>
                            ) : null}
                            {dueBadge ? (
                              <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${dueBadge.cls}`}>
                                <CalendarClock className="h-3 w-3" />
                                {dueBadge.label}
                              </span>
                            ) : null}
                            {hw.atMs !== null && hw.atMs !== undefined && hw.atMs > 0 ? (
                              <Link
                                href={buildSessionLink(hw.sessionId, {
                                  t: Math.max(0, Math.round(hw.atMs)),
                                })}
                                className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                              >
                                <Volume2 className="h-3 w-3" />
                                <span>原声 {formatMs(hw.atMs)}</span>
                              </Link>
                            ) : null}
                            <button
                              type="button"
                              data-testid={`homework-tutor-${hw.id}`}
                              onClick={() => handleAskSocraticTutor(hw)}
                              className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-medium text-primary transition hover:bg-primary/18"
                            >
                              <Sparkles className="h-3 w-3" />
                              <span>解题启发辅导</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {!isEditing ? (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startEdit(hw)}
                          title="编辑作业"
                          aria-label="编辑作业"
                          className="rounded-lg p-1.5 text-fg-subtle hover:bg-surface-muted hover:text-fg"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(hw)}
                          title="删除作业"
                          aria-label="删除作业"
                          className="rounded-lg p-1.5 text-fg-subtle hover:bg-surface-muted hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* 完成/恢复撤销轻提示 */}
      {undoToast ? (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-2xl bg-slate-900/92 px-4 py-2.5 text-[12.5px] text-white shadow-lift backdrop-blur-md lg:bottom-6 dark:bg-slate-800/95"
        >
          <span className="min-w-0 flex-1">{undoToast.message}</span>
          <button
            type="button"
            onClick={() => void handleUndoToggle()}
            className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300 transition hover:bg-white/25"
          >
            撤销
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setUndoToast(null)}
            className="shrink-0 rounded-full p-1 text-white/70 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteHomework}
        importance="low"
        title="删除这条随堂作业？"
        description={
          deleteTarget
            ? `${deleteTarget.courseName ? `${deleteTarget.courseName} · ` : ""}${(deleteTarget.promptMd || deleteTarget.title).slice(0, 48)}`
            : undefined
        }
      />
    </AppShell>
  );
}
