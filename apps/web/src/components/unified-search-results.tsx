"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Clock,
  CloudOff,
  FileText,
  Layers,
  Loader2,
  Mic,
  Search,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import {
  errorMessage,
  searchUnified,
  toApiError,
  type UnifiedAudioHit,
  type UnifiedCoursewareHit,
  type UnifiedFlashcardHit,
  type UnifiedNoteHit,
  type UnifiedSearchOut,
  type UnifiedSearchType,
  type UnifiedTermHit,
} from "@/lib/api";
import { isOnline } from "@/lib/device";
import { readFlashcardsCache, searchCachedNotesLocally } from "@/lib/offline-review";
import { buildSessionLink } from "@/lib/session-link";
import { cn } from "@/lib/utils";

export const UNIFIED_SEARCH_TYPES: Array<{
  id: UnifiedSearchType;
  label: string;
  shortLabel: string;
  icon: typeof BookOpen;
  badgeClass: string;
}> = [
  {
    id: "notes",
    label: "课堂笔记",
    shortLabel: "笔记",
    icon: BookOpen,
    badgeClass: "bg-blue-500/12 text-blue-600 dark:text-blue-400",
  },
  {
    id: "courseware",
    label: "课件全文",
    shortLabel: "课件",
    icon: FileText,
    badgeClass: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
  },
  {
    id: "audio",
    label: "录音逐字稿",
    shortLabel: "逐字稿",
    icon: Mic,
    badgeClass: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
  },
  {
    id: "flashcards",
    label: "知识闪卡",
    shortLabel: "闪卡",
    icon: Layers,
    badgeClass: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
  },
  {
    id: "terms",
    label: "专业术语",
    shortLabel: "术语",
    icon: BookMarked,
    badgeClass: "bg-teal-500/12 text-teal-600 dark:text-teal-400",
  },
];

const EMPTY_RESULT: UnifiedSearchOut = {
  query: "",
  total: 0,
  counts: { notes: 0, courseware: 0, audio: 0, flashcards: 0, terms: 0 },
  groups: { notes: [], courseware: [], audio: [], flashcards: [], terms: [] },
};

/** 格式化ms。 */
function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** 转义regexp。 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** UI 组件：渲染highlighttext界面与交互。 */
function HighlightText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q || !text) return <>{text}</>;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={idx}
            className="rounded bg-amber-500/18 px-0.5 font-semibold text-fg dark:bg-amber-400/25 dark:text-amber-200"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

/** UI 组件：渲染snippetcontent界面与交互。 */
function SnippetContent({ text, query }: { text: string; query: string }) {
  if (text.includes("$")) {
    return <KatexMarkdown content={text} compact />;
  }
  return <HighlightText text={text} query={query} />;
}

/** 执行离线多类型统一全局搜索。 */
async function runOfflineUnifiedSearch(
  query: string,
  courseId?: string | null,
): Promise<UnifiedSearchOut> {
  const qLow = query.trim().toLowerCase();
  const [localNotes, cachedCards] = await Promise.all([
    searchCachedNotesLocally(query, courseId || undefined),
    readFlashcardsCache({ courseId: courseId || undefined }),
  ]);

  const notes: UnifiedNoteHit[] = localNotes.map((h) => ({
    id: h.noteId,
    type: "notes",
    noteId: h.noteId,
    sessionId: h.sessionId,
    sessionTitle: h.sessionTitle,
    courseId: h.courseId,
    courseName: h.courseName,
    blockType: h.blockType,
    title: h.sessionTitle,
    snippet: h.snippet,
    confidenceScore: h.confidenceScore,
    needsReview: h.needsReview,
    createdAt: h.createdAt,
  }));

  const flashcards: UnifiedFlashcardHit[] = (cachedCards?.cards ?? [])
    .filter((card) => {
      const hay = `${card.frontMd} ${card.backMd} ${(card.tags ?? []).join(" ")}`.toLowerCase();
      return hay.includes(qLow);
    })
    .slice(0, 8)
    .map((card) => ({
      id: card.id,
      type: "flashcards",
      cardId: card.id,
      sessionId: card.sessionId,
      courseId: card.courseId,
      courseName: "本地缓存课程",
      frontMd: card.frontMd,
      backMd: card.backMd,
      snippet: `${card.frontMd} — ${card.backMd}`.slice(0, 150),
      tags: card.tags ?? [],
      repetitions: card.repetitions,
      dueNow: Date.parse(card.nextReviewAt) <= Date.now(),
    }));

  return {
    query,
    total: notes.length + flashcards.length,
    counts: {
      notes: notes.length,
      courseware: 0,
      audio: 0,
      flashcards: flashcards.length,
      terms: 0,
    },
    groups: {
      notes,
      courseware: [],
      audio: [],
      flashcards,
      terms: [],
    },
  };
}

interface UnifiedSearchResultsProps {
  query: string;
  courseId?: string | null;
  activeType?: UnifiedSearchType | "all";
  onActiveTypeChange?: (next: UnifiedSearchType | "all") => void;
  limitPerType?: number;
  compact?: boolean;
  onResultNavigate?: () => void;
  onSummaryChange?: (summary: { total: number; loading: boolean; offline: boolean }) => void;
  fullPageHref?: string;
}

/** UI 组件：渲染多类型统一全局搜索results界面与交互。 */
export function UnifiedSearchResults({
  query,
  courseId,
  activeType: controlledType,
  onActiveTypeChange,
  limitPerType = 8,
  compact = false,
  onResultNavigate,
  onSummaryChange,
  fullPageHref,
}: UnifiedSearchResultsProps) {
  const [internalType, setInternalType] = useState<UnifiedSearchType | "all">("all");
  const activeType = controlledType ?? internalType;
  const setActiveType = onActiveTypeChange ?? setInternalType;

  const [data, setData] = useState<UnifiedSearchOut>(EMPTY_RESULT);
  const [loading, setLoading] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      seqRef.current += 1;
      abortRef.current?.abort();
      setData(EMPTY_RESULT);
      setLoading(false);
      setOfflineMode(false);
      setError(null);
      onSummaryChange?.({ total: 0, loading: false, offline: false });
      return;
    }

    setLoading(true);
    onSummaryChange?.({ total: data.total, loading: true, offline: offlineMode });
    const seq = ++seqRef.current;

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        if (!isOnline()) {
          const offlineRes = await runOfflineUnifiedSearch(trimmed, courseId);
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setData(offlineRes);
          setOfflineMode(true);
          setError(null);
          onSummaryChange?.({ total: offlineRes.total, loading: false, offline: true });
          return;
        }
        const res = await searchUnified(trimmed, {
          courseId: courseId || undefined,
          limitPerType,
          includeArchived: true,
          signal: controller.signal,
        });
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setData(res);
        setOfflineMode(false);
        setError(null);
        onSummaryChange?.({ total: res.total, loading: false, offline: false });
      } catch (caught) {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        const apiErr = toApiError(caught);
        if (apiErr.category === "network" || !isOnline()) {
          const offlineRes = await runOfflineUnifiedSearch(trimmed, courseId);
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setData(offlineRes);
          setOfflineMode(true);
          setError(null);
          onSummaryChange?.({ total: offlineRes.total, loading: false, offline: true });
          return;
        }
        setData(EMPTY_RESULT);
        setOfflineMode(false);
        setError(errorMessage(caught).message);
        onSummaryChange?.({ total: 0, loading: false, offline: false });
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 220);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, courseId, limitPerType]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const visibleGroups = useMemo(() => {
    const typesToShow =
      activeType === "all"
        ? UNIFIED_SEARCH_TYPES
        : UNIFIED_SEARCH_TYPES.filter((t) => t.id === activeType);
    return typesToShow.filter((t) => (data.groups[t.id]?.length ?? 0) > 0);
  }, [activeType, data.groups]);

  if (!query.trim()) return null;

  const previewLimit = compact && activeType === "all" ? 3 : limitPerType;

  return (
    <div data-testid="unified-search-results" className="space-y-3">
      {/* 1. 顶部类型分组筛选胶囊（带右侧渐隐遮罩提示横向可滑） */}
      <div className="flex items-center justify-between gap-2">
        <ScrollFadeStrip
          testId="unified-search-tabs"
          className="min-w-0 flex-1"
          innerClassName="gap-1.5 pb-0.5"
          fadeRightPx={38}
        >
          <button
            type="button"
            data-testid="unified-tab-all"
            onClick={() => setActiveType("all")}
            className={cn(
              "pressable inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-medium transition",
              activeType === "all"
                ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
            )}
          >
            <span>全部</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-[1px] text-[10.5px] tabular-nums",
                activeType === "all" ? "bg-white/20 text-white" : "bg-surface-muted text-fg-subtle",
              )}
            >
              {data.total}
            </span>
          </button>

          {UNIFIED_SEARCH_TYPES.map((meta) => {
            const count = data.counts[meta.id] ?? 0;
            const selected = activeType === meta.id;
            return (
              <button
                key={meta.id}
                type="button"
                data-testid={`unified-tab-${meta.id}`}
                onClick={() => setActiveType(meta.id)}
                className={cn(
                  "pressable inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-medium transition",
                  selected
                    ? "bg-primary text-white shadow-xs dark:bg-blue-600"
                    : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
                )}
              >
                <span>{meta.shortLabel}</span>
                {count > 0 ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-[1px] text-[10.5px] tabular-nums",
                      selected ? "bg-white/20 text-white" : "bg-surface-muted text-fg-subtle",
                    )}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </ScrollFadeStrip>

        {fullPageHref ? (
          <Link
            href={fullPageHref}
            data-testid="unified-search-expand-link"
            onClick={onResultNavigate}
            className="pressable inline-flex min-h-[32px] shrink-0 items-center gap-0.5 rounded-full bg-primary/10 px-2.5 text-[11.5px] font-semibold text-primary hover:bg-primary/14"
          >
            <span>全屏搜</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </div>

      {/* 离线缓存提示 */}
      {offlineMode ? (
        <div
          data-testid="unified-search-offline-badge"
          className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-3 py-1 text-[11.5px] font-medium text-amber-700 dark:text-amber-300"
        >
          <CloudOff className="h-3.5 w-3.5" />
          <span>离线缓存模式 · 正在检索本机笔记与闪卡</span>
        </div>
      ) : null}

      {/* 加载中 */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-stroke/60 bg-surface/80 py-8 text-[12.5px] text-fg-subtle">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>正在检索笔记、课件全文、录音逐字稿、闪卡与术语…</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50/90 px-3.5 py-3 text-[12.5px] text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/45 dark:text-rose-300"
        >
          {error}
        </div>
      ) : visibleGroups.length === 0 ? (
        <div
          data-testid="unified-search-empty"
          className="rounded-2xl border border-dashed border-stroke/70 bg-surface/70 px-4 py-8 text-center"
        >
          <Search className="mx-auto h-6 w-6 text-fg-subtle opacity-60" />
          <p className="mt-2 text-[13px] font-medium text-fg">
            未在{activeType === "all" ? "全库 5 类资料" : UNIFIED_SEARCH_TYPES.find((t) => t.id === activeType)?.label}中找到「{query.trim()}」
          </p>
          <p className="mt-1 text-[11.5px] text-fg-subtle">
            可尝试缩短关键词、切换全部分类或去掉课程筛选
          </p>
        </div>
      ) : (
        /* 2. 按类型分组的结果卡片流 */
        <div className="space-y-3.5">
          {visibleGroups.map((meta) => {
            const Icon = meta.icon;
            const totalInGroup = data.counts[meta.id] ?? 0;

            return (
              <section
                key={meta.id}
                data-testid={`unified-group-${meta.id}`}
                className="space-y-2"
              >
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex h-6 w-6 items-center justify-center rounded-lg",
                        meta.badgeClass,
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <h3 className="text-[13.5px] font-semibold text-fg">{meta.label}</h3>
                    <span className="rounded-full bg-surface-muted px-2 py-[1px] text-[11px] font-medium tabular-nums text-fg-subtle">
                      {totalInGroup}
                    </span>
                  </div>
                  {compact && activeType === "all" && totalInGroup > previewLimit ? (
                    <button
                      type="button"
                      onClick={() => setActiveType(meta.id)}
                      className="text-[11.5px] font-medium text-primary hover:underline"
                    >
                      查看全部 {totalInGroup} 条
                    </button>
                  ) : null}
                </div>

                <div className="space-y-2">
                  {meta.id === "notes"
                    ? data.groups.notes.slice(0, previewLimit).map((hit: UnifiedNoteHit) => (
                        <Link
                          key={hit.id}
                          href={buildSessionLink(hit.sessionId, { noteId: hit.noteId })}
                          data-testid="unified-hit-notes"
                          onClick={onResultNavigate}
                          className="block rounded-2xl border border-stroke/65 bg-surface/95 p-3.5 transition hover:border-primary/40 hover:bg-surface"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                            <span className="rounded-full bg-blue-500/12 px-2 py-0.5 font-medium text-blue-600 dark:text-blue-400">
                              {hit.courseName}
                            </span>
                            <span className="max-w-[160px] truncate">{hit.sessionTitle}</span>
                            {hit.isArchived ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                <Archive className="h-2.5 w-2.5" />
                                已归档
                              </span>
                            ) : null}
                            {hit.needsReview ? (
                              <span className="rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-600">
                                待审校
                              </span>
                            ) : null}
                          </div>
                          {hit.title && hit.title !== hit.sessionTitle ? (
                            <p className="mt-1.5 text-[13px] font-semibold text-fg">
                              <HighlightText text={hit.title} query={query} />
                            </p>
                          ) : null}
                          <div className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-fg-muted">
                            <SnippetContent text={hit.snippet} query={query} />
                          </div>
                        </Link>
                      ))
                    : null}

                  {meta.id === "courseware"
                    ? data.groups.courseware.slice(0, previewLimit).map((hit: UnifiedCoursewareHit) => (
                        <Link
                          key={hit.id}
                          href={`/courseware?id=${encodeURIComponent(hit.coursewareId)}`}
                          data-testid="unified-hit-courseware"
                          onClick={onResultNavigate}
                          className="block rounded-2xl border border-stroke/65 bg-surface/95 p-3.5 transition hover:border-primary/40 hover:bg-surface"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                            <span className="rounded-full bg-sky-500/12 px-2 py-0.5 font-medium text-sky-600 dark:text-sky-400">
                              {hit.courseName}
                            </span>
                            <span className="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[10px] uppercase text-fg-muted">
                              {hit.fileType}
                            </span>
                            {hit.matchedPage ? (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                                第 {hit.matchedPage} 页命中
                              </span>
                            ) : hit.pageCount > 0 ? (
                              <span>共 {hit.pageCount} 页</span>
                            ) : null}
                            {hit.isArchived ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                <Archive className="h-2.5 w-2.5" />
                                已归档
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 text-[13.5px] font-semibold text-fg">
                            <HighlightText text={hit.title} query={query} />
                          </p>
                          <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-fg-muted">
                            <HighlightText text={hit.snippet} query={query} />
                          </p>
                        </Link>
                      ))
                    : null}

                  {meta.id === "audio"
                    ? data.groups.audio.slice(0, previewLimit).map((hit: UnifiedAudioHit) => (
                        <Link
                          key={hit.id}
                          href={buildSessionLink(hit.sessionId, {
                            t: Math.max(0, Math.round(hit.startMs)),
                          })}
                          data-testid="unified-hit-audio"
                          onClick={onResultNavigate}
                          className="block rounded-2xl border border-stroke/65 bg-surface/95 p-3.5 transition hover:border-primary/40 hover:bg-surface"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                            <span className="rounded-full bg-rose-500/12 px-2 py-0.5 font-medium text-rose-600 dark:text-rose-400">
                              {hit.courseName}
                            </span>
                            <span className="max-w-[140px] truncate">{hit.sessionTitle}</span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                              <Clock className="h-3 w-3" />
                              {formatMs(hit.startMs)}
                            </span>
                            {hit.speakerLabel ? (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] text-fg-muted">
                                {hit.speakerLabel}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-fg">
                            <HighlightText text={hit.snippet} query={query} />
                          </p>
                        </Link>
                      ))
                    : null}

                  {meta.id === "flashcards"
                    ? data.groups.flashcards.slice(0, previewLimit).map((hit: UnifiedFlashcardHit) => (
                        <Link
                          key={hit.id}
                          href={`/flashcards?courseId=${encodeURIComponent(hit.courseId)}&q=${encodeURIComponent(query.trim())}`}
                          data-testid="unified-hit-flashcards"
                          onClick={onResultNavigate}
                          className="block rounded-2xl border border-stroke/65 bg-surface/95 p-3.5 transition hover:border-primary/40 hover:bg-surface"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                            <span className="rounded-full bg-violet-500/12 px-2 py-0.5 font-medium text-violet-600 dark:text-violet-400">
                              {hit.courseName}
                            </span>
                            {hit.dueNow ? (
                              <span className="rounded-full bg-orange-500/12 px-2 py-0.5 font-medium text-orange-600 dark:text-orange-400">
                                待复习
                              </span>
                            ) : (
                              <span>已复习 {hit.repetitions} 次</span>
                            )}
                            {hit.isArchived ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                <Archive className="h-2.5 w-2.5" />
                                已归档
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1.5 text-[13px] font-semibold text-fg">
                            <SnippetContent text={hit.frontMd} query={query} />
                          </div>
                          <div className="mt-1 line-clamp-2 text-[12px] text-fg-subtle">
                            <SnippetContent text={hit.backMd} query={query} />
                          </div>
                        </Link>
                      ))
                    : null}

                  {meta.id === "terms"
                    ? data.groups.terms.slice(0, previewLimit).map((hit: UnifiedTermHit) => (
                        <Link
                          key={hit.id}
                          href={`/terms?courseId=${encodeURIComponent(hit.courseId)}&q=${encodeURIComponent(hit.canonicalTerm)}`}
                          data-testid="unified-hit-terms"
                          onClick={onResultNavigate}
                          className="block rounded-2xl border border-stroke/65 bg-surface/95 p-3.5 transition hover:border-primary/40 hover:bg-surface"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-fg-subtle">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-teal-500/12 px-2 py-0.5 font-medium text-teal-600 dark:text-teal-400">
                                {hit.courseName}
                              </span>
                              {hit.aliases.slice(0, 2).map((alias) => (
                                <span
                                  key={alias}
                                  className="rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] text-fg-muted"
                                >
                                  {alias}
                                </span>
                              ))}
                            </div>
                            <span className="font-mono text-[10.5px] tabular-nums">
                              出现 {hit.hitCount} 次
                            </span>
                          </div>
                          <p className="mt-1.5 text-[13.5px] font-semibold text-fg">
                            <HighlightText text={hit.canonicalTerm} query={query} />
                          </p>
                          {hit.definitionMd ? (
                            <div className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-fg-muted">
                              <SnippetContent text={hit.definitionMd} query={query} />
                            </div>
                          ) : null}
                        </Link>
                      ))
                    : null}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
