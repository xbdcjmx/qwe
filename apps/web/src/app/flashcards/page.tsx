"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  CloudOff,
  Download,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { InteropExportDialog } from "@/components/interop-export-dialog";
import { KatexMarkdown } from "@/components/katex-markdown";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { errorMessage, toApiError, typedCall } from "@/lib/api";
import { exportAnkiApkg } from "@/lib/export-service";
import { isOnline } from "@/lib/device";
import { buildSessionLink } from "@/lib/session-link";
import {
  getPendingReviewCount,
  readFlashcardsCache,
  syncOfflineFlashcardReviews,
  writeFlashcardsCache,
} from "@/lib/offline-review";
import type { Course, FlashcardOut, SessionSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

interface CourseGroup {
  courseId: string;
  courseName: string;
  cards: FlashcardOut[];
  dueCount: number;
}

/** 判断是否duenow。 */
function isDueNow(nextReviewAt: string): boolean {
  const ts = Date.parse(nextReviewAt);
  return Number.isFinite(ts) ? ts <= Date.now() : true;
}

/** UI 组件：渲染闪卡列表repocontent界面与交互。 */
function FlashcardsRepoContent() {
  const searchParams = useSearchParams();
  const initialCourseId = searchParams.get("courseId") || "all";
  const initialQuery = searchParams.get("q") || "";

  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const courses = useMemo(() => coursesQuery.data ?? [], [coursesQuery.data]);
  const sessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).filter(
        (s) => s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes" && s.sessionMode !== "meeting",
      ),
    [sessionsQuery.data],
  );

  const [cards, setCards] = useState<FlashcardOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offlineCachedAt, setOfflineCachedAt] = useState<number | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncingReviews, setSyncingReviews] = useState(false);

  const [activeCourseId, setActiveCourseId] = useState<string>(initialCourseId);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<FlashcardOut | null>(null);
  const [editingCard, setEditingCard] = useState<FlashcardOut | null>(null);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // 手动新建闪卡
  const [createOpen, setCreateOpen] = useState(false);
  const [createCourseId, setCreateCourseId] = useState("");
  const [createFront, setCreateFront] = useState("");
  const [createBack, setCreateBack] = useState("");
  const [creating, setCreating] = useState(false);

  // 从课堂 AI 生成闪卡
  const [genOpen, setGenOpen] = useState(false);
  const [genSessionId, setGenSessionId] = useState("");
  const [generating, setGenerating] = useState(false);
  const [exportingAnki, setExportingAnki] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const loadCards = useCallback(async () => {
    setLoading(true);
    setError(null);
    const pendingBefore = await getPendingReviewCount();
    setPendingSyncCount(pendingBefore);

    if (!isOnline()) {
      const cached = await readFlashcardsCache();
      if (cached) {
        setCards(cached.cards);
        setOfflineCachedAt(cached.updatedAt);
      }
      setLoading(false);
      return;
    }

    try {
      if (pendingBefore > 0) {
        const synced = await syncOfflineFlashcardReviews();
        setPendingSyncCount(synced.remaining);
        if (synced.synced > 0) {
          setNotice(`已自动同步 ${synced.synced} 条离线闪卡复习评分。`);
        }
      }
      const rows = await typedCall<FlashcardOut[]>("/flashcards?limit=200");
      const safe = Array.isArray(rows) ? rows : [];
      setCards(safe);
      setOfflineCachedAt(null);
      void writeFlashcardsCache(safe);
    } catch (caught) {
      const apiErr = toApiError(caught);
      if (apiErr.category === "network") {
        const cached = await readFlashcardsCache();
        if (cached) {
          setCards(cached.cards);
          setOfflineCachedAt(cached.updatedAt);
          setError(null);
          return;
        }
      }
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  useEffect(() => {
    const onOnline = () => {
      void loadCards();
    };
    const onSynced = () => {
      void getPendingReviewCount().then(setPendingSyncCount);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("scholarpulse:review-synced", onSynced);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("scholarpulse:review-synced", onSynced);
    };
  }, [loadCards]);

  useEffect(() => {
    const paramCourse = searchParams.get("courseId");
    if (paramCourse) setActiveCourseId(paramCourse);
  }, [searchParams]);

  const courseNameById = useMemo(() => {
    const map = new Map<string, string>();
    courses.forEach((c: Course) => map.set(c.id, c.name));
    sessions.forEach((s: SessionSummary) => {
      if (s.courseId && s.courseName && !map.has(s.courseId)) {
        map.set(s.courseId, s.courseName);
      }
    });
    return map;
  }, [courses, sessions]);

  const sessionById = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    sessions.forEach((s) => map.set(s.id, s));
    return map;
  }, [sessions]);

  const groups = useMemo<CourseGroup[]>(() => {
    const bucket = new Map<string, CourseGroup>();
    const q = searchQuery.trim().toLowerCase();

    for (const card of cards) {
      if (q) {
        const hay = `${card.frontMd} ${card.backMd} ${(card.tags ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cid = card.courseId || "general";
      const cname = courseNameById.get(cid) || "通用学习";
      let group = bucket.get(cid);
      if (!group) {
        group = { courseId: cid, courseName: cname, cards: [], dueCount: 0 };
        bucket.set(cid, group);
      }
      group.cards.push(card);
      if (isDueNow(card.nextReviewAt)) group.dueCount += 1;
    }

    return Array.from(bucket.values()).sort((a, b) => b.dueCount - a.dueCount || b.cards.length - a.cards.length);
  }, [cards, courseNameById, searchQuery]);

  const visibleGroups = useMemo(
    () => (activeCourseId === "all" ? groups : groups.filter((g) => g.courseId === activeCourseId)),
    [activeCourseId, groups],
  );

  const totalDue = useMemo(() => cards.filter((c) => isDueNow(c.nextReviewAt)).length, [cards]);

  const toggleFlip = (cardId: string) => {
    setFlippedIds((prev) => ({ ...prev, [cardId]: !prev[cardId] }));
  };

  /** 手动创建一张新的正反面复习闪卡并加入当前列表。 */
  async function handleCreateCard(e: React.FormEvent) {
    e.preventDefault();
    if (!createFront.trim() || !createBack.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const targetCourseId =
        createCourseId || (activeCourseId !== "all" && courseNameById.has(activeCourseId) ? activeCourseId : "");
      const created = await typedCall<FlashcardOut>("/flashcards/from-agent", {
        method: "POST",
        body: JSON.stringify({
          sourceId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          courseId: targetCourseId || null,
          frontMd: createFront.trim(),
          backMd: createBack.trim(),
        }),
      });
      setCards((prev) => [created, ...prev]);
      setCreateOpen(false);
      setCreateFront("");
      setCreateBack("");
      setNotice("闪卡已创建并加入对应课程复习队列。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  /** 调用 AI 从选定课堂实录中自动提炼并批量生成复习闪卡。 */
  async function handleGenerateFromSession(e: React.FormEvent) {
    e.preventDefault();
    const sid = genSessionId || sessions[0]?.id;
    if (!sid || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const generated = await typedCall<FlashcardOut[]>(`/sessions/${encodeURIComponent(sid)}/flashcards/generate`, {
        method: "POST",
        body: JSON.stringify({ maxCards: 8 }),
      });
      await loadCards();
      setGenOpen(false);
      setNotice(`已从课堂智能生成 ${generated.length} 张闪卡，并按课程归档。`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setGenerating(false);
    }
  }

  /** 确认删除指定闪卡并刷新本地与远端闪卡列表。 */
  async function confirmDeleteCard() {
    if (!deleteTarget) return;
    await typedCall(`/flashcards/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
    setCards((prev) => prev.filter((c) => c.id !== deleteTarget.id));
    setNotice("已从闪卡仓库移除该卡片。");
  }

  /** 打开闪卡编辑弹窗并回填原题面、答案与标签内容。 */
  function openEditCard(card: FlashcardOut) {
    setEditingCard(card);
    setEditFront(card.frontMd);
    setEditBack(card.backMd);
  }

  /** 提交修改后的闪卡正反面内容并更新列表视图。 */
  async function handleSaveCardEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCard || !editFront.trim() || !editBack.trim() || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      const updated = await typedCall<FlashcardOut>(
        `/flashcards/${encodeURIComponent(editingCard.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            frontMd: editFront.trim(),
            backMd: editBack.trim(),
          }),
        },
      );
      setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      void writeFlashcardsCache([updated]);
      setEditingCard(null);
      setNotice("闪卡内容已更新。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingEdit(false);
    }
  }

  /** 将当前筛选范围的闪卡快速导出为 Anki .apkg 文件。 */
  async function handleQuickExportAnki() {
    if (exportingAnki) return;
    setExportingAnki(true);
    setError(null);
    const activeName =
      activeCourseId !== "all" ? courseNameById.get(activeCourseId) || undefined : undefined;
    const outcome = await exportAnkiApkg({
      courseId: activeCourseId !== "all" ? activeCourseId : undefined,
      courseName: activeName,
    });
    if (outcome.status === "web" || outcome.status === "shared") {
      setNotice("已生成 Anki 牌组包（.apkg），含按课程分级牌组与 MathJax 公式。");
    } else if (outcome.status === "error") {
      setError(outcome.message);
    }
    setExportingAnki(false);
  }

  return (
    <AppShell
      active="flashcards"
      title="闪卡仓库"
      subtitle="按课程分类归档 · 间隔复习 · 支持 Anki / Obsidian 互通"
      mobileBack={{ href: "/", label: "首页" }}
    >
      <div className="space-y-4 pb-6">
        {offlineCachedAt || pendingSyncCount > 0 ? (
          <div
            data-testid="flashcards-offline-cache"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/70 bg-amber-50/90 px-4 py-2.5 text-[12px] text-amber-800"
          >
            <span className="inline-flex items-center gap-1.5">
              <CloudOff className="h-3.5 w-3.5 shrink-0" />
              {offlineCachedAt
                ? `离线缓存模式 · 展示 ${new Date(offlineCachedAt).toLocaleTimeString("zh-CN")} 同步的 ${cards.length} 张闪卡，可离线进入复习`
                : `有 ${pendingSyncCount} 条离线复习评分待同步`}
            </span>
            {pendingSyncCount > 0 ? (
              <button
                type="button"
                disabled={syncingReviews}
                onClick={async () => {
                  setSyncingReviews(true);
                  try {
                    const res = await syncOfflineFlashcardReviews();
                    setPendingSyncCount(res.remaining);
                    if (res.synced > 0) {
                      setNotice(`已同步 ${res.synced} 条离线闪卡评分！`);
                      void loadCards();
                    }
                  } finally {
                    setSyncingReviews(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <RefreshCw className={cn("h-3 w-3", syncingReviews && "animate-spin")} />
                立即同步 ({pendingSyncCount})
              </button>
            ) : null}
          </div>
        ) : null}

        {/* 顶部概览与直达复习联动 */}
        <section className="liquid-glass-card p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="grid grid-cols-3 divide-x divide-stroke/50 text-center sm:flex sm:items-center sm:gap-5 sm:divide-x-0 sm:text-left">
              <div className="px-1 sm:px-0">
                <p className="kpi-label">累计闪卡</p>
                <p className="kpi-value mt-1">{cards.length}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">今日待复习</p>
                <p className="kpi-value mt-1 text-primary">{totalDue}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">课程分类</p>
                <p className="kpi-value mt-1">{groups.length}</p>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                <button
                  type="button"
                  onClick={() => {
                    setGenSessionId(sessions[0]?.id || "");
                    setGenOpen(true);
                  }}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-2xl !px-3.5 !text-[12.5px]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  从课堂生成
                </button>
                <button
                  type="button"
                  data-testid="flashcard-create-open"
                  onClick={() => setCreateOpen(true)}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-2xl !px-3.5 !text-[12.5px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建闪卡
                </button>
                <button
                  type="button"
                  data-testid="flashcards-export-anki"
                  disabled={exportingAnki || cards.length === 0}
                  onClick={() => void handleQuickExportAnki()}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-2xl !px-3.5 !text-[12.5px] disabled:opacity-50"
                >
                  {exportingAnki ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  )}
                  导出 Anki
                </button>
                <button
                  type="button"
                  data-testid="flashcards-export-obsidian"
                  onClick={() => setExportDialogOpen(true)}
                  className="liquid-glass-action !min-h-[38px] justify-center !rounded-2xl !px-3.5 !text-[12.5px]"
                >
                  <Download className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                  Obsidian
                </button>
              </div>
              <Link
                href={activeCourseId !== "all" ? `/review?courseId=${encodeURIComponent(activeCourseId)}` : "/review"}
                data-testid="flashcards-start-review"
                className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-2xl px-4 text-[13px] font-medium"
              >
                <Sparkles className="h-4 w-4" />
                <span>{activeCourseId !== "all" ? "复习当前课程" : "开始今日复习"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {/* 搜索与按课程分类筛选 */}
          <div className="mt-4 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
              <input
                type="search"
                data-testid="flashcards-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索闪卡问题、答案、公式或标签…"
                className="w-full rounded-2xl border border-stroke/70 bg-surface/90 py-2.5 pl-9 pr-3 text-[13px] text-fg outline-none focus:border-primary/40 dark:border-white/10"
              />
            </div>

            {groups.length > 0 ? (
              <ScrollFadeStrip testId="flashcards-course-tabs" innerClassName="gap-1.5 pb-0.5" fadeRightPx={36}>
                <button
                  type="button"
                  onClick={() => setActiveCourseId("all")}
                  className={cn(
                    "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                    activeCourseId === "all"
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg",
                  )}
                >
                  全部课程 ({cards.length})
                </button>
                {groups.map((g) => (
                  <button
                    key={g.courseId}
                    type="button"
                    onClick={() => setActiveCourseId(g.courseId)}
                    className={cn(
                      "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                      activeCourseId === g.courseId
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    {g.courseName} ({g.cards.length}
                    {g.dueCount > 0 ? ` · ${g.dueCount}待复` : ""})
                  </button>
                ))}
              </ScrollFadeStrip>
            ) : null}
          </div>
        </section>

        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />
        {notice ? (
          <p role="status" className="rounded-2xl border border-emerald-300/60 bg-emerald-50/85 px-4 py-2.5 text-[12.5px] text-emerald-700">
            {notice}
          </p>
        ) : null}

        {loading ? (
          <div className="liquid-glass-card flex items-center justify-center rounded-3xl py-14 text-[13px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在按课程归类整理闪卡…
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="liquid-glass-card rounded-3xl px-6 py-12 text-center">
            <Layers className="mx-auto h-9 w-9 text-primary/70" />
            <p className="mt-3 text-[14.5px] font-semibold text-fg">当前分类暂无闪卡</p>
            <p className="mt-1 text-[12px] text-fg-subtle">
              可点击「新建闪卡」，或从已录制的课堂笔记一键生成重点记忆卡片
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="liquid-glass-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
              >
                <Plus className="h-4 w-4" />
                创建第一张闪卡
              </button>
              <Link
                href="/notes"
                className="liquid-glass-action !min-h-[38px] !rounded-xl !px-4 !text-[12.5px]"
              >
                <BookOpen className="h-4 w-4 text-primary" />
                去全部笔记选择课堂
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleGroups.map((group) => (
              <section
                key={group.courseId}
                data-testid="flashcards-course-group"
                className="liquid-glass-card p-4 sm:p-5"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-stroke/40 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-primary/12 text-primary">
                      <Layers className="h-4 w-4" />
                    </span>
                    <h2 className="heading-section">{group.courseName}</h2>
                    <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-fg-muted">
                      {group.cards.length} 张
                    </span>
                    {group.dueCount > 0 ? (
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700">
                        {group.dueCount} 待复习
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        已巩固
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/notes?q=${encodeURIComponent(group.courseName)}`}
                      className="text-[12px] text-fg-subtle hover:text-primary"
                    >
                      查看课程笔记
                    </Link>
                    <Link
                      href={`/review?courseId=${encodeURIComponent(group.courseId)}`}
                      className="liquid-glass-action !min-h-[32px] !px-3 !text-[12px]"
                    >
                      复习本课 →
                    </Link>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.cards.map((card) => {
                    const isFlipped = Boolean(flippedIds[card.id]);
                    const due = isDueNow(card.nextReviewAt);
                    const sourceSession = sessionById.get(card.sessionId);
                    return (
                      <article
                        key={card.id}
                        data-testid="flashcard-repo-item"
                        className="flex flex-col justify-between rounded-2xl border border-white/70 bg-white/70 p-3.5 shadow-xs transition hover:bg-white/85"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 font-medium",
                                due ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700",
                              )}
                            >
                              {due ? "待复习" : `间隔 ${card.intervalDays} 天`}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleFlip(card.id)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-fg-muted hover:bg-surface hover:text-primary"
                              >
                                <RotateCw className="h-3 w-3" />
                                {isFlipped ? "看正面" : "翻看答案"}
                              </button>
                              <button
                                type="button"
                                data-testid="flashcard-edit-btn"
                                onClick={() => openEditCard(card)}
                                aria-label="编辑闪卡"
                                className="rounded-lg p-1.5 text-fg-subtle hover:bg-surface hover:text-primary"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid="flashcard-delete-btn"
                                onClick={() => setDeleteTarget(card)}
                                aria-label="删除闪卡"
                                className="rounded-lg p-1.5 text-fg-subtle hover:bg-rose-500/10 hover:text-danger"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleFlip(card.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                toggleFlip(card.id);
                              }
                            }}
                            className="mt-2.5 min-h-[78px] cursor-pointer rounded-xl bg-white/65 p-2.5 text-[12.5px]"
                          >
                            <p className="mb-1 font-mono text-[10px] text-fg-subtle">
                              {isFlipped ? "背面 · 解析/答案" : "正面 · 核心问题"}
                            </p>
                            <KatexMarkdown content={isFlipped ? card.backMd : card.frontMd} compact />
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-stroke/35 pt-2 text-[10.5px] text-fg-subtle">
                          <span className="truncate">
                            {sourceSession ? `来自：${sourceSession.title}` : card.tags?.[0] || "智能记忆卡片"}
                          </span>
                          {sourceSession ? (
                            <Link
                              href={buildSessionLink(sourceSession.id)}
                              className="shrink-0 font-medium text-primary hover:underline"
                            >
                              原课堂 →
                            </Link>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* 手动新建闪卡弹窗 */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建记忆闪卡"
        description="按课程归档至闪卡仓库，自动加入智能记忆复习计划"
        placement="bottom"
        testId="create-flashcard-dialog"
        footer={
          <>
            <button type="button" onClick={() => setCreateOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={creating || !createFront.trim() || !createBack.trim()}
              onClick={(e) => void handleCreateCard(e)}
              data-testid="create-flashcard-submit"
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              保存到仓库
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => void handleCreateCard(e)}>
          <label className="block text-[12.5px] text-fg-muted">
            所属课程分类
            <select
              value={createCourseId}
              onChange={(e) => setCreateCourseId(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
            >
              <option value="">通用学习（未指定课程）</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片正面（问题 / 定理名称）
            <input
              value={createFront}
              onChange={(e) => setCreateFront(e.target.value)}
              data-testid="flashcard-front-input"
              placeholder="输入正面问题或核心概念…"
              className="mt-1 min-h-[42px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
            />
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片背面（完整推导 / 核心要点，支持 LaTeX）
            <textarea
              rows={3}
              value={createBack}
              onChange={(e) => setCreateBack(e.target.value)}
              data-testid="flashcard-back-input"
              placeholder="输入答案要点或公式…"
              className="mt-1 w-full rounded-xl border border-stroke bg-white p-3 text-[13px] text-fg outline-none focus:border-primary"
            />
          </label>
        </form>
      </Dialog>

      {/* 从课堂 AI 一键生成闪卡弹窗 */}
      <Dialog
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="从课堂笔记生成闪卡"
        description="选择已录制的课堂，AI 自动提炼核心概念与公式成卡"
        placement="bottom"
        testId="generate-flashcard-dialog"
        footer={
          <>
            <button type="button" onClick={() => setGenOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={generating || sessions.length === 0}
              onClick={(e) => void handleGenerateFromSession(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {generating ? "AI 提炼中…" : "一键生成闪卡"}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {sessions.length === 0 ? (
            <p className="rounded-xl bg-amber-50 p-3 text-[12.5px] text-amber-800">
              当前暂无课堂记录，请先到「课堂录记」或「随手速记」记录课程内容。
            </p>
          ) : (
            <label className="block text-[12.5px] text-fg-muted">
              选择来源课堂
              <select
                value={genSessionId || sessions[0]?.id || ""}
                onChange={(e) => setGenSessionId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.courseName} · {s.title} ({s.noteBlockCount} 条笔记)
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </Dialog>

      {/* 在线编辑闪卡弹窗 */}
      <Dialog
        open={editingCard !== null}
        onClose={() => setEditingCard(null)}
        title="编辑记忆闪卡"
        description="修改卡片正反面内容或公式，保留原有记忆复习节奏"
        placement="bottom"
        testId="edit-flashcard-dialog"
        footer={
          <>
            <button type="button" onClick={() => setEditingCard(null)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={savingEdit || !editFront.trim() || !editBack.trim()}
              onClick={(e) => void handleSaveCardEdit(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              保存修改
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => void handleSaveCardEdit(e)}>
          <label className="block text-[12.5px] text-fg-muted">
            卡片正面（问题 / 定理名称）
            <input
              value={editFront}
              onChange={(e) => setEditFront(e.target.value)}
              className="input-base mt-1"
            />
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片背面（完整推导 / 核心要点，支持 LaTeX）
            <textarea
              rows={4}
              value={editBack}
              onChange={(e) => setEditBack(e.target.value)}
              className="input-base mt-1"
            />
          </label>
        </form>
      </Dialog>

      <InteropExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        courseId={activeCourseId}
        courseName={activeCourseId !== "all" ? courseNameById.get(activeCourseId) : undefined}
      />

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteCard}
        importance="medium"
        title="删除这张记忆闪卡？"
        description={
          deleteTarget
            ? `「${deleteTarget.frontMd.slice(0, 32)}${deleteTarget.frontMd.length > 32 ? "…" : ""}」已记录 ${deleteTarget.repetitions} 次记忆巩固，删后将失去其间隔调度记录。`
            : undefined
        }
      />
    </AppShell>
  );
}

/** 页面组件：渲染闪卡列表视图并管理页面交互状态。 */
export default function FlashcardsPage() {
  return (
    <Suspense fallback={<p className="p-4 text-[13px] text-fg-muted">正在加载闪卡仓库…</p>}>
      <FlashcardsRepoContent />
    </Suspense>
  );
}
