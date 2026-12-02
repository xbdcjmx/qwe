"use client";

import Link from "next/link";
import {
  Activity,
  Archive,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  FileText,
  FolderKanban,
  HelpCircle,
  Layers,
  Loader2,
  PenTool,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { AddToTopicModal } from "@/components/add-to-topic-modal";
import { FreeformNotesSection } from "@/components/freeform-notes-section";
import { InlineErrorBanner } from "@/components/inline-alert";
import { InteropExportDialog } from "@/components/interop-export-dialog";
import { KatexMarkdown } from "@/components/katex-markdown";
import { NotesSearch } from "@/components/notes-search";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { errorMessage, typedCall } from "@/lib/api";
import {
  filterRealCourses,
  isHomeworkContainerSession,
  normalizeCourseNameKey,
} from "@/lib/course-filters";
import { buildSessionLink } from "@/lib/session-link";
import {
  readSessionsCache,
  writeSessionDetailCache,
  writeSessionsCache,
} from "@/lib/session-cache";
import {
  readRecentNotesCache,
  writeRecentNotesCache,
  type CachedRecentNote,
} from "@/lib/offline-review";
import type { NoteBlock, SessionDetail, SessionSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

interface RecentNote extends CachedRecentNote {
  note: NoteBlock;
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  courseId?: string | null;
}

/** 页面组件：渲染笔记列表视图并管理页面交互状态。 */
export default function NotesPage() {
  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const [courseId, setCourseId] = useState("");
  const [recent, setRecent] = useState<RecentNote[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [cachedSessions, setCachedSessions] = useState<SessionSummary[]>([]);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [initialQuery, setInitialQuery] = useState("");
  const [deletedSessionIds, setDeletedSessionIds] = useState<Set<string>>(() => new Set());
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<SessionSummary | null>(null);
  const [deleteNoteTarget, setDeleteNoteTarget] = useState<RecentNote | null>(null);
  const [topicTargetSession, setTopicTargetSession] = useState<SessionSummary | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [freeformCreateSignal, setFreeformCreateSignal] = useState(0);

  // 支持首页搜索跳转 /notes?q=...（避免 useSearchParams 的静态预渲染约束）
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q") || "";
    if (q) setInitialQuery(q);
  }, []);

  const courses = useMemo(() => filterRealCourses(coursesQuery.data ?? []), [coursesQuery.data]);
  const sessions = useMemo(
    () =>
      (sessionsQuery.data ?? cachedSessions).filter(
        (s) =>
          s.sessionMode !== "assistant_cards" &&
          s.sessionMode !== "assistant_notes" &&
          !isHomeworkContainerSession(s) &&
          !deletedSessionIds.has(s.id),
      ),
    [cachedSessions, deletedSessionIds, sessionsQuery.data],
  );
  const loading = sessionsQuery.isLoading || recentLoading;
  const errorSource = coursesQuery.error ?? sessionsQuery.error;
  const error = errorSource && !cachedAt ? errorMessage(errorSource).message : null;

  useEffect(() => {
    if (!sessionsQuery.data) return;
    setCachedAt(null);
    void writeSessionsCache(sessionsQuery.data);
  }, [sessionsQuery.data]);

  useEffect(() => {
    if (!sessionsQuery.error) return;
    let cancelled = false;
    void Promise.all([readSessionsCache(), readRecentNotesCache()]).then(([cachedSess, cachedNotes]) => {
      if (cancelled) return;
      if (cachedSess) {
        setCachedSessions(cachedSess.sessions);
        setCachedAt(cachedSess.updatedAt);
      }
      if (cachedNotes && cachedNotes.notes.length > 0) {
        setRecent(cachedNotes.notes.slice(0, 12));
        setCachedAt((prev) => prev ?? cachedNotes.updatedAt);
      }
      setRecentLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionsQuery.error]);

  useEffect(() => {
    const list = sessionsQuery.data;
    if (!list) {
      setRecentLoading(false);
      return;
    }
    let cancelled = false;
    const recentSessions = [...list]
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, 8);
    setRecentLoading(true);
    void Promise.all(
      recentSessions.map(async (session) => {
        try {
          const detail = await typedCall<SessionDetail>(`/sessions/${session.id}/detail`);
          // 同步写入本地课堂详情缓存，支持断网直接点开课堂复习全部笔记
          void writeSessionDetailCache(detail);
          return { session, detail };
        } catch {
          return null;
        }
      }),
    )
      .then((details) => {
        if (cancelled) return;
        const notes: RecentNote[] = [];
        for (const entry of details) {
          if (!entry) continue;
          for (const note of entry.detail.noteBlocks) {
            notes.push({
              note,
              sessionId: entry.session.id,
              sessionTitle: entry.session.title,
              courseName: entry.session.courseName,
              courseId: entry.session.courseId,
            });
          }
        }
        notes.sort((left, right) => right.note.createdAt.localeCompare(left.note.createdAt));
        if (notes.length > 0) {
          setRecent(notes.slice(0, 12));
          void writeRecentNotesCache(notes);
        } else {
          // 网络局部失败时尝试回退读取本地近期笔记缓存
          void readRecentNotesCache().then((cached) => {
            if (!cancelled && cached?.notes?.length) {
              setRecent(cached.notes.slice(0, 12));
            }
          });
        }
      })
      .finally(() => {
        if (!cancelled) setRecentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionsQuery.data]);

  const selectedCourseObj = courses.find((c) => c.id === courseId) ?? null;

  const filteredSessions = useMemo(
    () =>
      courseId
        ? sessions.filter(
            (session) =>
              session.courseId === courseId ||
              (selectedCourseObj &&
                normalizeCourseNameKey(session.courseName) ===
                  normalizeCourseNameKey(selectedCourseObj.name)),
          )
        : sessions,
    [sessions, courseId, selectedCourseObj],
  );

  const filteredRecent = useMemo(
    () =>
      courseId
        ? recent.filter(
            (item) =>
              item.courseId === courseId ||
              (selectedCourseObj &&
                normalizeCourseNameKey(item.courseName) ===
                  normalizeCourseNameKey(selectedCourseObj.name)),
          )
        : recent,
    [recent, courseId, selectedCourseObj],
  );

  // Compute telemetry metrics
  const totalNotes = useMemo(
    () => sessions.reduce((sum, s) => sum + (s.noteBlockCount || 0), 0),
    [sessions],
  );
  const totalReviewNeeded = useMemo(
    () => sessions.reduce((sum, s) => sum + (s.needsReviewCount || 0), 0),
    [sessions],
  );

  /** 复制笔记中的 LaTeX 数学公式源码并提示复制成功。 */
  function copyFormula(noteId: string, content: string) {
    // Extract latex math block if available or whole content
    const match = content.match(/\$\$(.+?)\$\$/s) || content.match(/\$([^\$]+?)\$/);
    const toCopy = match ? match[1].trim() : content;
    navigator.clipboard.writeText(toCopy).then(() => {
      setCopiedId(noteId);
      setTimeout(() => setCopiedId(null), 2000);
    });
  }

  return (
    <AppShell
      active="notes"
      title="课堂笔记"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-testid="notes-header-freeform-btn"
            onClick={() => setFreeformCreateSignal((n) => n + 1)}
            className="liquid-glass-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
          >
            <PenTool className="h-3.5 w-3.5" />
            新建手写画板
          </button>
          <button
            type="button"
            data-testid="notes-export-obsidian"
            onClick={() => setExportDialogOpen(true)}
            className="liquid-glass-action !min-h-[36px] !rounded-full !text-[12.5px]"
          >
            <Download className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
            导出 Obsidian / Anki
          </button>
          <Link
            href="/archive"
            data-testid="notes-archive-link"
            className="liquid-glass-action !min-h-[36px] !rounded-full !text-[12.5px]"
          >
            <Archive className="h-3.5 w-3.5 text-amber-600" />
            归档库
          </Link>
          <Link href="/reports/compose" className="liquid-glass-action !min-h-[36px] !rounded-full !text-[12.5px]">
            <FileText className="h-3.5 w-3.5 text-emerald-600" />
            AI 报告写作
          </Link>
          <Link href="/topics" className="liquid-glass-action !min-h-[36px] !rounded-full !text-[12.5px]">
            <Layers className="h-3.5 w-3.5 text-violet-600" />
            跨课专题
          </Link>
          <Link href="/courseware" className="liquid-glass-action hidden !min-h-[36px] !rounded-full !text-[12.5px] lg:inline-flex">
            <FileText className="h-3.5 w-3.5 text-sky-600" />
            课件仓库
          </Link>
          <Link href="/flashcards" className="liquid-glass-action hidden !min-h-[36px] !rounded-full !text-[12.5px] lg:inline-flex">
            <Layers className="h-3.5 w-3.5 text-teal-600" />
            闪卡仓库
          </Link>
          <Link href="/workspace" className="liquid-glass-action hidden !min-h-[36px] !rounded-full !text-[12.5px] lg:inline-flex">
            <Layers className="h-3.5 w-3.5" />
            知识图谱
          </Link>
          <Link href="/capture" className="liquid-glass-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium">
            <BookOpen className="h-3.5 w-3.5" />
            开始录音
          </Link>
        </div>
      }
    >
      <InlineErrorBanner message={error} className="mb-4" />
      {cachedAt ? (
        <p
          className="mb-4 rounded-xl border border-warning-border bg-warning-soft px-4 py-2.5 text-[12px] text-warning"
          data-testid="notes-offline-cache"
        >
          离线复习模式：已加载 {new Date(cachedAt).toLocaleString("zh-CN")} 的本地缓存（{sessions.length} 场课堂
          {recent.length > 0 ? `、${recent.length} 条近期笔记` : ""}），可离线浏览与检索。
        </p>
      ) : null}

      {/* 核心指标概览：三列均分统一字号与无斜杠数字 */}
      <section className="mb-5 grid min-w-0 grid-cols-3 gap-2.5 sm:gap-3.5">
        <div className="liquid-glass-card min-w-0 p-3 sm:p-4">
          <div className="flex items-center justify-between text-fg-subtle">
            <span className="kpi-label truncate">课堂场次</span>
            <Activity className="hidden h-4 w-4 text-primary sm:block" />
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="kpi-value">{sessions.length}</span>
            <span className="text-[12px] text-fg-muted">场</span>
          </div>
        </div>

        <div className="liquid-glass-card min-w-0 p-3 sm:p-4">
          <div className="flex items-center justify-between text-fg-subtle">
            <span className="kpi-label truncate">笔记数量</span>
            <FileText className="hidden h-4 w-4 text-success sm:block" />
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="kpi-value">{totalNotes}</span>
            <span className="text-[12px] text-fg-muted">条</span>
          </div>
        </div>

        <div className="liquid-glass-card min-w-0 p-3 sm:p-4">
          <div className="flex items-center justify-between text-fg-subtle">
            <span className="kpi-label truncate">待复核</span>
            <HelpCircle className="hidden h-4 w-4 text-danger sm:block" />
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="kpi-value text-danger">{totalReviewNeeded}</span>
            <span className="text-[12px] text-fg-muted">条</span>
          </div>
        </div>
      </section>

      {/* 主工作区 */}
      <div className="min-w-0 space-y-6">
        <FreeformNotesSection
          selectedCourseId={courseId}
          selectedCourseName={selectedCourseObj?.name ?? null}
          createSignal={freeformCreateSignal}
        />

        <NotesSearch courseId={courseId} initialQuery={initialQuery} />

        <div className="grid min-w-0 gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          {/* 左侧：课堂档案 */}
          <section className="liquid-glass-card min-w-0 overflow-hidden rounded-2xl p-4 sm:p-5" data-testid="notes-courses">
            <div className="min-w-0 space-y-2.5 border-b border-stroke/50 pb-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold text-fg">全部课堂笔记</h2>
                  <p className="mt-0.5 text-[11.5px] text-fg-subtle">按课程点击筛选</p>
                </div>
                <span className="shrink-0 rounded-full bg-white/75 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-fg-subtle">
                  {filteredSessions.length} 场
                </span>
              </div>
              <div
                className="no-scrollbar flex w-full max-w-full items-center gap-1.5 overflow-x-auto pb-0.5"
                data-testid="notes-course-filter"
              >
                <button
                  type="button"
                  onClick={() => setCourseId("")}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                    courseId === ""
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg",
                  )}
                >
                  全部课程 ({courses.length})
                </button>
                {courses.map((course) => (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => setCourseId(course.id)}
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                      courseId === course.id
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    {course.name}
                  </button>
                ))}
              </div>
            </div>

            <ul className="mt-4 space-y-2.5" data-testid="notes-sessions">
              {loading ? (
                <li className="flex items-center gap-2 py-4 text-[12px] text-fg-subtle">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" /> 正在加载课堂档案…
                </li>
              ) : filteredSessions.length === 0 ? (
                <li className="rounded-xl border border-dashed border-stroke px-3 py-8 text-center text-[12px] text-fg-subtle">
                  当前分类下暂无记录，前往「课堂录音」即可开始创建。
                </li>
              ) : (
                filteredSessions.map((session) => (
                  <li key={session.id} className="flex items-center gap-2">
                    <Link
                      href={buildSessionLink(session.id)}
                      data-testid="notes-session"
                      className="group flex min-h-[52px] min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border border-white/60 bg-white/60 p-3.5 transition-all duration-150 hover:bg-white/85 hover:shadow-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-medium text-fg group-hover:text-primary">
                            {session.title}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-fg-subtle">
                          <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-medium text-fg">
                            {session.courseName}
                          </span>
                          <span>·</span>
                          <span>{session.noteBlockCount} 条笔记</span>
                          {session.needsReviewCount > 0 ? (
                            <>
                              <span>·</span>
                              <span className="text-amber-700">{session.needsReviewCount} 待核对</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary group-hover:opacity-100" />
                    </Link>
                    <button
                      type="button"
                      aria-label={`将 ${session.title} 加入专题`}
                      title="加入跨课专题"
                      onClick={() => setTopicTargetSession(session)}
                      className="shrink-0 rounded-xl p-2 text-fg-subtle transition hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400"
                    >
                      <FolderKanban className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      data-testid="notes-session-delete"
                      aria-label={`删除 ${session.title}`}
                      onClick={() => setDeleteSessionTarget(session)}
                      className="shrink-0 rounded-xl p-2 text-fg-subtle transition hover:bg-rose-500/10 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))
              )}
            </ul>
          </section>

          {/* 右侧：近期笔记与公式精选 */}
          <section className="liquid-glass-card min-w-0 overflow-hidden rounded-2xl p-4 sm:p-5" data-testid="notes-recent">
            <div className="flex items-center justify-between border-b border-stroke/50 pb-3.5">
              <div>
                <h2 className="text-[16px] font-semibold text-fg">近期重点与公式</h2>
                <p className="mt-0.5 text-[11.5px] text-fg-subtle">支持一键复制 LaTeX 公式</p>
              </div>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-fg-subtle">
                {filteredRecent.length} 条
              </span>
            </div>

            {loading ? (
              <p className="mt-4 flex items-center gap-2 py-6 text-[12px] text-fg-subtle">
                <Loader2 className="h-4 w-4 animate-spin text-primary" /> 正在整理近期笔记…
              </p>
            ) : filteredRecent.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-stroke px-3 py-10 text-center text-[12px] text-fg-subtle">
                {courseId ? "该课程下暂无近期笔记。" : "暂无笔记内容。录音转写或随手速记后会自动汇聚于此。"}
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {filteredRecent.map((item) => {
                  const hasFormula = /\$\$?.+?\$\$?/s.test(item.note.contentMd);
                  return (
                  <li key={item.note.id} className="group relative">
                    <div className="block rounded-xl border border-white/60 bg-white/65 p-4 transition-all duration-150 hover:bg-white/85 hover:shadow-sm">
                      {/* 顶部元信息 */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke/40 pb-2.5 text-[11px] text-fg-subtle">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-white/85 px-2 py-0.5 font-medium text-fg">
                            {item.courseName}
                          </span>
                          <Link
                            href={buildSessionLink(item.sessionId, { noteId: item.note.id })}
                            className="max-w-[150px] truncate underline-offset-2 hover:underline hover:text-primary"
                          >
                            {item.sessionTitle}
                          </Link>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {item.note.needsReview ? (
                            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                              待核对
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              已确认
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => copyFormula(item.note.id, item.note.contentMd)}
                            title={hasFormula ? "复制公式代码" : "复制笔记正文"}
                            className="rounded p-1 text-fg-subtle hover:bg-white/75 hover:text-fg"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            data-testid="notes-item-delete"
                            onClick={() => setDeleteNoteTarget(item)}
                            title="删除这条笔记"
                            className="rounded p-1 text-fg-subtle hover:bg-rose-50 hover:text-danger"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                          {copiedId === item.note.id ? (
                            <span className="font-mono text-[10px] text-success">已复制</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3 overflow-hidden text-[13px] text-fg">
                        <KatexMarkdown content={item.note.contentMd} compact />
                      </div>

                      <div className="mt-3.5 flex items-center justify-end border-t border-stroke/35 pt-2 text-[11px]">
                        <Link
                          href={buildSessionLink(item.sessionId, { noteId: item.note.id })}
                          data-testid="notes-recent-note"
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          <span>查看原声与详情</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </div>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      <DeleteConfirmDialog
        open={deleteSessionTarget !== null}
        onClose={() => setDeleteSessionTarget(null)}
        importance={
          deleteSessionTarget &&
          (deleteSessionTarget.audioSegmentCount > 0 || deleteSessionTarget.noteBlockCount > 0)
            ? "high"
            : "medium"
        }
        title={deleteSessionTarget ? `删除课堂「${deleteSessionTarget.title}」？` : "删除课堂？"}
        description={
          deleteSessionTarget
            ? `包含 ${deleteSessionTarget.audioSegmentCount} 段录音、${deleteSessionTarget.noteBlockCount} 条笔记与知识检索记录。`
            : undefined
        }
        onConfirm={async () => {
          if (!deleteSessionTarget) return;
          const sid = deleteSessionTarget.id;
          await typedCall(`/sessions/${encodeURIComponent(sid)}`, { method: "DELETE" });
          setDeletedSessionIds((prev) => new Set(prev).add(sid));
          setRecent((prev) => prev.filter((item) => item.sessionId !== sid));
          void sessionsQuery.refetch();
        }}
      />

      {topicTargetSession ? (
        <AddToTopicModal
          open={topicTargetSession !== null}
          onClose={() => setTopicTargetSession(null)}
          itemType="session"
          itemId={topicTargetSession.id}
          itemTitle={topicTargetSession.title}
          itemSnippet={`${topicTargetSession.courseName} · ${topicTargetSession.noteBlockCount} 条笔记`}
        />
      ) : null}

      <InteropExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        courseId={courseId || "all"}
        courseName={courses.find((c) => c.id === courseId)?.name}
      />

      <DeleteConfirmDialog
        open={deleteNoteTarget !== null}
        onClose={() => setDeleteNoteTarget(null)}
        importance="medium"
        title="删除这条结构化笔记？"
        description={
          deleteNoteTarget
            ? `所属课堂：${deleteNoteTarget.courseName} · ${deleteNoteTarget.sessionTitle}（同时清理其向量索引与证据链接）`
            : undefined
        }
        onConfirm={async () => {
          if (!deleteNoteTarget) return;
          const nid = deleteNoteTarget.note.id;
          await typedCall(`/notes/${encodeURIComponent(nid)}`, { method: "DELETE" });
          setRecent((prev) => prev.filter((item) => item.note.id !== nid));
        }}
      />
    </AppShell>
  );
}
