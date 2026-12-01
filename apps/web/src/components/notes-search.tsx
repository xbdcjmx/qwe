"use client";

import Link from "next/link";
import { Clock, Loader2, Mic, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { errorMessage, toApiError, typedCall } from "@/lib/api";
import { isOnline } from "@/lib/device";
import { searchCachedNotesLocally } from "@/lib/offline-review";
import { buildSessionLink } from "@/lib/session-link";
import { KatexMarkdown } from "@/components/katex-markdown";
import { UnifiedSearchResults } from "@/components/unified-search-results";
import type { AudioSearchHitOut, AudioSearchOut, SearchHit, SearchResult } from "@/lib/types";

/** 格式化ms。 */
function formatMs(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** UI 组件：渲染笔记列表全局搜索界面与交互。 */
export function NotesSearch({ courseId, initialQuery = "" }: { courseId?: string; initialQuery?: string }) {
  const [mode, setMode] = useState<"notes" | "audio" | "unified">("notes");
  const [query, setQuery] = useState(initialQuery);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [audioHits, setAudioHits] = useState<AudioSearchHitOut[]>([]);
  const [total, setTotal] = useState(0);
  const [offlineMode, setOfflineMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // 首页/深链带 ?q= 进入时自动回填并触发检索
  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || mode === "unified") {
      seqRef.current += 1;
      abortRef.current?.abort();
      setHits([]);
      setAudioHits([]);
      setTotal(0);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    const seq = ++seqRef.current;
    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const params = new URLSearchParams({ q: trimmed });
        if (courseId) params.set("courseId", courseId);

        if (mode === "audio") {
          const data = await typedCall<AudioSearchOut>(`/search/audio?${params.toString()}`, {
            signal: controller.signal,
          });
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setOfflineMode(false);
          setAudioHits(data.hits ?? []);
          setTotal(data.total ?? 0);
        } else {
          if (!isOnline()) {
            const localHits = await searchCachedNotesLocally(trimmed, courseId);
            if (seq !== seqRef.current || controller.signal.aborted) return;
            setOfflineMode(true);
            setHits(localHits);
            setTotal(localHits.length);
            setError(null);
            return;
          }
          const data = await typedCall<SearchResult>(`/search?${params.toString()}`, {
            signal: controller.signal,
          });
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setOfflineMode(false);
          setHits(data.hits ?? []);
          setTotal(data.total ?? 0);
        }
        setError(null);
      } catch (caught) {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        const apiErr = toApiError(caught);
        if (mode === "notes" && (apiErr.category === "network" || !isOnline())) {
          const localHits = await searchCachedNotesLocally(trimmed, courseId);
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setOfflineMode(true);
          setHits(localHits);
          setTotal(localHits.length);
          setError(null);
          return;
        }
        setOfflineMode(false);
        setHits([]);
        setAudioHits([]);
        setTotal(0);
        setError(errorMessage(caught).message);
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [query, courseId, mode]);

  useEffect(() => () => abortRef.current?.abort(), []);

  return (
    <section className="card min-w-0 max-w-full overflow-hidden p-4 sm:p-5" data-testid="notes-search">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex max-w-full items-center gap-1 rounded-lg border border-stroke bg-surface-muted/50 p-1">
          <button
            type="button"
            onClick={() => setMode("notes")}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition sm:px-3 ${
              mode === "notes"
                ? "bg-surface text-primary shadow-xs"
                : "text-fg-subtle hover:text-fg"
            }`}
          >
            搜笔记推导
          </button>
          <button
            type="button"
            onClick={() => setMode("audio")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium transition sm:px-3 ${
              mode === "audio"
                ? "bg-surface text-primary shadow-xs"
                : "text-fg-subtle hover:text-fg"
            }`}
          >
            <Mic className="h-3.5 w-3.5 shrink-0" />
            搜原声逐字稿
          </button>
          <button
            type="button"
            data-testid="notes-search-unified-tab"
            onClick={() => setMode("unified")}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition sm:px-3 ${
              mode === "unified"
                ? "bg-surface text-primary shadow-xs"
                : "text-fg-subtle hover:text-fg"
            }`}
          >
            全局 5 类
          </button>
        </div>
        {query.trim() && !loading && mode !== "unified" ? (
          <span className="font-mono text-[11px] tabular-nums text-fg-subtle" data-testid="notes-search-count">
            {offlineMode ? `离线缓存 · 共 ${total} 条匹配` : `共 ${total} 条匹配`}
          </span>
        ) : null}
      </div>

      <label className="relative block">
        <span className="sr-only">搜索</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            mode === "unified"
              ? "同时搜笔记、课件全文、录音逐字稿、闪卡、术语…"
              : mode === "audio"
                ? "检索课堂录音原声、板书讲解片段…"
                : "搜索课堂笔记、公式与疑问…"
          }
          data-testid="notes-search-input"
          className="h-10 w-full rounded-lg border border-stroke bg-surface pl-9 pr-9 text-[13px] text-fg placeholder:text-fg-subtle outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/30"
        />
        {loading ? (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-fg-subtle" />
        ) : null}
      </label>

      {error ? (
        <p className="mt-3 rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {mode === "unified" && query.trim() ? (
        <div className="mt-4">
          <UnifiedSearchResults
            query={query}
            courseId={courseId}
            limitPerType={8}
            fullPageHref={`/search?q=${encodeURIComponent(query.trim())}`}
          />
        </div>
      ) : query.trim() && !loading && !error ? (
        <div className="mt-4" data-testid="notes-results">
          {mode === "notes" ? (
            hits.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-stroke px-3 py-6 text-center text-[12px] text-fg-subtle">
                未检索到匹配笔记，可尝试更换关键词或课程分类。
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {hits.map((hit) => (
                  <li key={hit.noteId}>
                    <Link
                      href={buildSessionLink(hit.sessionId, { noteId: hit.noteId })}
                      data-testid="notes-hit"
                      className="block rounded-lg border border-stroke bg-surface p-3.5 transition-colors duration-150 hover:border-stroke-strong hover:bg-surface-muted/50"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle">
                        <span className="rounded-md border border-stroke bg-surface-muted px-2 py-0.5 text-fg">
                          {hit.courseName}
                        </span>
                        <span className="truncate">{hit.sessionTitle}</span>
                        <span className="font-mono tabular-nums">置信度 {Math.round(hit.confidenceScore * 100)}%</span>
                        {hit.needsReview ? (
                          <span className="rounded-md border border-danger/25 bg-danger/10 px-2 py-0.5 font-mono text-danger">
                            待审校
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 text-[13px] leading-relaxed text-fg">
                        <KatexMarkdown content={hit.snippet} compact />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : audioHits.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-stroke px-3 py-6 text-center text-[12px] text-fg-subtle">
              录音库中未找到包含此关键词的原声音频片段。
            </p>
          ) : (
            <ul className="mt-2.5 space-y-2">
              {audioHits.map((ahit) => (
                <li key={ahit.segmentId}>
                  <Link
                    href={buildSessionLink(ahit.sessionId, { t: Math.max(0, Math.round(ahit.startMs)) })}
                    className="block rounded-lg border border-stroke bg-surface p-3.5 transition-colors duration-150 hover:border-stroke-strong hover:bg-surface-muted/50"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle">
                      <span className="rounded-md border border-stroke bg-surface-muted px-2 py-0.5 text-fg">
                        {ahit.courseName}
                      </span>
                      <span className="truncate">{ahit.sessionTitle}</span>
                      <span className="inline-flex items-center gap-1 font-mono text-primary">
                        <Clock className="h-3 w-3" />
                        {formatMs(ahit.startMs)} - {formatMs(ahit.endMs)}
                      </span>
                      {ahit.speakerLabel ? (
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] text-fg-muted">
                          {ahit.speakerLabel}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-fg">{ahit.snippet}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}