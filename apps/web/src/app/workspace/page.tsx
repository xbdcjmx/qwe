"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  Loader2,
  Network,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { ExportButtons } from "@/components/export-buttons";
import { InlineErrorBanner } from "@/components/inline-alert";
import { RagAnswer } from "@/components/rag-answer";
import { SocraticPanel } from "@/components/socratic-panel";
import { errorMessage, typedCall } from "@/lib/api";
import { getAuthSession } from "@/lib/auth-session";
import { filterRealCourses } from "@/lib/course-filters";
import { buildSessionLink } from "@/lib/session-link";
import type { CitationRef } from "@/lib/sse";
import { useSyncStore } from "@/lib/sync-store";
import type {
  ConceptDetail,
  Course,
  KnowledgeGraph,
  SessionSummary,
} from "@/lib/types";
import { cn, formatDateTime, percent } from "@/lib/utils";
import { useCoursesQuery } from "@/queries/hooks";

const KnowledgeGraphView = dynamic(
  () => import("@/components/knowledge-graph").then((module) => module.KnowledgeGraphView),
  {
    ssr: false,
    loading: () => (
      <div className="mt-4 flex h-[360px] items-center justify-center rounded-2xl border border-stroke/60 bg-white/60 text-[12px] text-fg-subtle">
        正在加载知识图谱…
      </div>
    ),
  },
);

/** 页面组件：渲染学习工作台视图并管理页面交互状态。 */
export default function WorkspacePage() {
  const router = useRouter();
  const coursesQuery = useCoursesQuery();
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [courseFilter, setCourseFilter] = useState<string>("all");
  const [selectedConcept, setSelectedConcept] = useState<string | null>(null);
  const [conceptDetail, setConceptDetail] = useState<ConceptDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [conceptLoading, setConceptLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportSessionId, setExportSessionId] = useState("");
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [scopedSessionId, setScopedSessionId] = useState("");
  const [graphVisible, setGraphVisible] = useState(true);
  const [conceptQuery, setConceptQuery] = useState("");

  useEffect(() => {
    if (!window.matchMedia("(min-width: 1024px)").matches) setGraphVisible(false);
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("sessionId");
    const reqCourse = params.get("courseId");
    if (requested) {
      setScopedSessionId(requested);
      setExportSessionId(requested);
    }
    if (reqCourse) {
      setCourseFilter(reqCourse);
    }
  }, []);

  const connect = useSyncStore((state) => state.connect);
  const disconnect = useSyncStore((state) => state.disconnect);
  const subscribe = useSyncStore((state) => state.subscribe);
  const lastMessage = useSyncStore((state) => state.lastMessage);

  const load = useCallback(async () => {
    try {
      const graphPath =
        courseFilter !== "all"
          ? `/graph?courseId=${encodeURIComponent(courseFilter)}`
          : "/graph";
      const [graphData, sessionData] = await Promise.all([
        typedCall<KnowledgeGraph>(graphPath),
        typedCall<SessionSummary[]>("/sessions"),
      ]);
      const realSessions = (Array.isArray(sessionData) ? sessionData : []).filter(
        (s) => s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes",
      );
      setGraph(graphData);
      setSessions(realSessions);
      setExportSessionId((previous) => previous || realSessions[0]?.id || "");
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, [courseFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const accountId = getAuthSession()?.account?.id;
    if (!accountId) return;
    connect(accountId, "desktop");
    return () => disconnect();
  }, [connect, disconnect]);

  useEffect(() => {
    const offSynced = subscribe("note_synced", () => void load());
    const offUpdated = subscribe("notes_updated", () => void load());
    const offProgress = subscribe("job_progress", () => void load());
    return () => {
      offSynced();
      offUpdated();
      offProgress();
    };
  }, [subscribe, load]);

  useEffect(() => {
    if (lastMessage?.type === "notes_updated") {
      void load();
    }
  }, [lastMessage, load]);

  const courses = useMemo(() => {
    const raw: Array<{ id: string; name: string }> = [];
    (coursesQuery.data ?? []).forEach((c: Course) => raw.push({ id: c.id, name: c.name }));
    sessions.forEach((s) => {
      if (s.courseId && s.courseName) {
        raw.push({ id: s.courseId, name: s.courseName });
      }
    });
    return filterRealCourses(raw).map((c) => ({ id: c.id, name: c.name }));
  }, [coursesQuery.data, sessions]);

  const selectConcept = async (concept: string) => {
    setSelectedConcept(concept);
    setConceptLoading(true);
    setConceptDetail(null);
    try {
      const detail = await typedCall<ConceptDetail>(
        `/graph/concepts/${encodeURIComponent(concept)}`,
      );
      setConceptDetail(detail);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setConceptLoading(false);
    }
  };

  const handleExtractGraph = async () => {
    if (extracting) return;
    setExtracting(true);
    setError(null);
    setNotice(null);
    try {
      const payload: { courseId?: string; sessionId?: string } = {};
      if (courseFilter !== "all") {
        payload.courseId = courseFilter;
      } else if (focusSessionId) {
        payload.sessionId = focusSessionId;
      }
      const res = await typedCall<{
        nodesCreated: number;
        edgesCreated: number;
        warnings?: string[];
      }>("/graph/extract", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await load();
      setNotice(
        res.nodesCreated > 0 || res.edgesCreated > 0
          ? `已抽取 ${res.nodesCreated} 个概念节点与 ${res.edgesCreated} 条关联边。`
          : res.warnings?.[0] || "已完成图谱扫描；新增课堂笔记后可再次抽取更多关联。",
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setExtracting(false);
    }
  };

  const totalNotes = sessions.reduce((total, item) => total + (item.noteBlockCount || 0), 0);
  const totalReview = sessions.reduce((total, item) => total + (item.needsReviewCount || 0), 0);
  const nodeCount = graph?.nodes.length ?? 0;
  const edgeCount = graph?.edges.length ?? 0;
  const coverage = totalNotes > 0 ? 1 - totalReview / totalNotes : 1;

  const exportTarget =
    sessions.find((item) => item.id === exportSessionId) ||
    sessions.find((item) => item.id === scopedSessionId) ||
    sessions[0];
  const focusSessionId =
    scopedSessionId ||
    conceptDetail?.notes[0]?.sessionId ||
    exportTarget?.id ||
    sessions[0]?.id ||
    "";

  const filteredNodes = useMemo(() => {
    const needle = conceptQuery.trim().toLowerCase();
    const nodes = graph?.nodes ?? [];
    if (!needle) return nodes;
    return nodes.filter((node) => node.label.toLowerCase().includes(needle));
  }, [conceptQuery, graph]);

  const jumpToEvidence = (citation: CitationRef) => {
    const targetSessionId =
      (citation as CitationRef & { sessionId?: string | null }).sessionId || focusSessionId;
    if (!targetSessionId) return;
    if (citation.pptPageNum !== null && citation.pptPageNum !== undefined) {
      router.push(buildSessionLink(targetSessionId, { ppt: citation.pptPageNum }));
      return;
    }
    if (citation.audioStartMs !== null && citation.audioStartMs !== undefined) {
      router.push(buildSessionLink(targetSessionId, { t: Math.max(0, Math.round(citation.audioStartMs)) }));
    }
  };

  return (
    <AppShell
      active="workspace"
      title="知识图谱"
      subtitle="跨课程概念关联、可验证问答与推导溯源"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="workspace-extract-graph"
            disabled={extracting || sessions.length === 0}
            onClick={() => void handleExtractGraph()}
            className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:opacity-45"
          >
            {extracting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {extracting ? "抽取中" : "AI 建图"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="刷新图谱"
            className="liquid-glass-action !min-h-[34px] !rounded-full !px-2.5 !text-[12px]"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>
      }
    >
      <div className="space-y-4 pb-6">
        <InlineErrorBanner message={error} />
        {notice ? (
          <div className="liquid-glass-banner rounded-2xl border-emerald-300/60 bg-emerald-50/80 px-4 py-2.5 text-[12px] text-emerald-700">
            {notice}
          </div>
        ) : null}

        {/* 顶部核心统计 + 课程筛选胶囊（与课件/闪卡/笔记页完全一致） */}
        <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
          <div className="grid grid-cols-4 divide-x divide-stroke/50 text-center">
            <div className="px-1">
              <p className="kpi-label">概念节点</p>
              <p className="kpi-value mt-1 text-primary">{nodeCount}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">关系边</p>
              <p className="kpi-value mt-1">{edgeCount}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">课堂数</p>
              <p className="kpi-value mt-1">{sessions.length}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">核对率</p>
              <p className="kpi-value mt-1 text-emerald-600">{percent(coverage)}</p>
            </div>
          </div>

          {courses.length > 0 ? (
            <div
              className="no-scrollbar mt-3.5 flex items-center gap-1.5 overflow-x-auto border-t border-stroke/40 pt-3"
              data-testid="workspace-course-tabs"
            >
              <button
                type="button"
                onClick={() => setCourseFilter("all")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition",
                  courseFilter === "all"
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg",
                )}
              >
                全部课程
              </button>
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCourseFilter(c.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition",
                    courseFilter === c.id
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg",
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <div className="grid min-w-0 gap-5 lg:grid-cols-[1.35fr_0.65fr]">
          <div className="min-w-0 space-y-4" data-testid="workspace-main">
            <section className="liquid-glass-card min-w-0 overflow-hidden p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="heading-section">概念关系网络</h2>
                  <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                    点击任一概念节点即可回溯原课堂笔记
                  </p>
                </div>
                <div className="flex rounded-xl border border-stroke/70 bg-white/70 p-0.5 text-[12px] dark:bg-white/5">
                  <button
                    type="button"
                    data-testid="graph-list-toggle"
                    onClick={() => setGraphVisible(false)}
                    className={cn(
                      "min-h-[32px] rounded-lg px-3 font-medium transition-colors",
                      !graphVisible
                        ? "bg-primary text-primary-on shadow-xs"
                        : "text-fg-subtle hover:text-fg",
                    )}
                  >
                    概念列表
                  </button>
                  <button
                    type="button"
                    data-testid="graph-map-toggle"
                    onClick={() => setGraphVisible(true)}
                    className={cn(
                      "min-h-[32px] rounded-lg px-3 font-medium transition-colors",
                      graphVisible
                        ? "bg-primary text-primary-on shadow-xs"
                        : "text-fg-subtle hover:text-fg",
                    )}
                  >
                    图谱视图
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="mt-4 flex h-[280px] items-center justify-center rounded-2xl border border-stroke/60 bg-surface-muted/60 text-[12px] text-fg-subtle">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                  正在加载知识图谱…
                </div>
              ) : graph && graph.nodes.length > 0 ? (
                graphVisible ? (
                  <div className="mt-4 min-w-0">
                    <KnowledgeGraphView
                      graph={graph}
                      selected={selectedConcept}
                      onSelect={(id) => void selectConcept(id)}
                    />
                  </div>
                ) : (
                  <div className="mt-4 min-w-0">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                      <input
                        type="search"
                        value={conceptQuery}
                        onChange={(event) => setConceptQuery(event.target.value)}
                        data-testid="graph-concept-search"
                        aria-label="搜索概念"
                        placeholder="搜索知识点，例如“梯度”“矩阵”… "
                        className="w-full rounded-2xl border border-white/70 bg-white/80 py-2.5 pl-9 pr-3 text-[13px] text-fg outline-none focus:border-primary/40 dark:border-white/10 dark:bg-slate-800/80"
                      />
                    </div>
                    <ul
                      className="mt-2.5 max-h-[42vh] space-y-1.5 overflow-y-auto overscroll-contain"
                      data-testid="graph-concept-list"
                    >
                      {filteredNodes.map((node) => (
                        <li key={node.id}>
                          <button
                            type="button"
                            onClick={() => void selectConcept(node.id)}
                            className={cn(
                              "flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-left text-[13.5px] transition",
                              selectedConcept === node.id
                                ? "border-primary/45 bg-primary/10 font-medium text-primary"
                                : "border-white/70 bg-white/75 text-fg hover:border-primary/30 dark:border-white/10 dark:bg-slate-800/70",
                            )}
                          >
                            <span className="truncate">{node.label}</span>
                            <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-fg-subtle">
                              权重 {node.weight}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {filteredNodes.length === 0 ? (
                      <p className="mt-3 rounded-xl border border-dashed border-stroke px-3 py-6 text-center text-[12px] text-fg-subtle">
                        没有匹配概念，可清空关键词或切换图谱视图。
                      </p>
                    ) : null}
                  </div>
                )
              ) : (
                <div className="mt-4 flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-stroke/80 bg-surface-muted/45 px-5 py-6 text-center">
                  <Network className="h-7 w-7 text-primary/65" />
                  <h3 className="mt-2.5 text-[14.5px] font-semibold text-fg">当前还没有概念节点</h3>
                  <p className="mt-1.5 max-w-sm text-[12px] leading-relaxed text-fg-muted">
                    录课或整理笔记后，点击「AI 建图」即可自动提取知识点与前驱推导关系。
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {sessions.length > 0 ? (
                      <button
                        type="button"
                        disabled={extracting}
                        onClick={() => void handleExtractGraph()}
                        className="liquid-glass-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        立即 AI 建图
                      </button>
                    ) : null}
                    <Link
                      href="/capture"
                      className="liquid-glass-action !min-h-[36px] !rounded-xl !px-4 !text-[12.5px]"
                    >
                      去采集课堂
                    </Link>
                  </div>
                </div>
              )}
            </section>

            {/* 选中概念关联笔记 */}
            <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="heading-section truncate">
                  {selectedConcept ? `「${selectedConcept}」关联笔记` : "选中概念关联笔记"}
                </h2>
                {conceptLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                ) : null}
              </div>
              <div className="mt-3 space-y-2">
                {conceptDetail && conceptDetail.notes.length > 0 ? (
                  conceptDetail.notes.map((note) => (
                    <Link
                      key={note.noteId}
                      href={buildSessionLink(note.sessionId, { noteId: note.noteId })}
                      className="block min-w-0 rounded-xl border border-white/70 bg-white/75 px-3.5 py-3 transition hover:border-primary/40 dark:border-white/10 dark:bg-slate-800/70"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="break-words text-[13px] font-medium text-fg">
                          {note.courseName} · {note.sessionTitle}
                        </p>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums",
                            note.needsReview
                              ? "bg-amber-50 text-amber-700"
                              : "bg-emerald-50 text-emerald-700",
                          )}
                        >
                          置信度 {percent(note.confidenceScore)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 break-words text-[12px] leading-5 text-fg-muted">
                        {note.contentMd}
                      </p>
                    </Link>
                  ))
                ) : (
                  <p className="rounded-xl border border-dashed border-stroke/70 px-4 py-6 text-center text-[12px] text-fg-subtle">
                    {selectedConcept
                      ? "该概念暂未关联具体笔记块。"
                      : "点击上方概念节点，查看它出现在哪些课堂与推导步骤中。"}
                  </p>
                )}
              </div>
            </section>
          </div>

          <div className="min-w-0 space-y-4" data-testid="workspace-side">
            <RagAnswer
              courseId={
                courseFilter !== "all" ? courseFilter : exportTarget?.courseId ?? null
              }
              sessionId={focusSessionId || null}
              hasEvidence={sessions.length > 0 && totalNotes > 0}
              onEvidenceJump={jumpToEvidence}
            />

            <SocraticPanel
              noteBlockId={conceptDetail?.notes[0]?.noteId ?? null}
              sessionId={focusSessionId || null}
            />

            {/* 导出带引用笔记：自定义悬浮选择器（无原生 select） */}
            <section className="liquid-glass-card relative min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h2 className="heading-section">导出带引用笔记</h2>
                <Download className="h-4 w-4 text-fg-subtle" />
              </div>

              <div className="relative mt-3">
                <button
                  type="button"
                  data-testid="workspace-export-picker"
                  disabled={sessions.length === 0}
                  onClick={() => setExportPickerOpen((v) => !v)}
                  className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border border-white/70 bg-white/80 px-3 text-left text-[12.5px] text-fg transition hover:border-primary/40 disabled:opacity-50 dark:border-white/10 dark:bg-slate-800/75"
                >
                  <span className="truncate">
                    {exportTarget
                      ? `${exportTarget.courseName} · ${exportTarget.title}`
                      : "暂无可导出课堂"}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-fg-subtle transition-transform",
                      exportPickerOpen && "rotate-180",
                    )}
                  />
                </button>
                {exportPickerOpen && sessions.length > 0 ? (
                  <>
                    <div
                      aria-hidden
                      className="fixed inset-0 z-20"
                      onClick={() => setExportPickerOpen(false)}
                    />
                    <div className="absolute left-0 top-full z-30 mt-1.5 max-h-52 w-full space-y-0.5 overflow-y-auto rounded-2xl bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.16)] ring-1 ring-slate-200/90 dark:bg-slate-900 dark:ring-white/15">
                      {sessions.map((item) => {
                        const active = item.id === exportTarget?.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setExportSessionId(item.id);
                              setExportPickerOpen(false);
                            }}
                            className={cn(
                              "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12px]",
                              active
                                ? "bg-primary/10 font-medium text-primary"
                                : "text-fg hover:bg-slate-100/80 dark:hover:bg-white/10",
                            )}
                          >
                            <span className="truncate">
                              {item.courseName} · {item.title}
                            </span>
                            {active ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </div>

              <div className="mt-3">
                <ExportButtons sessionId={exportTarget?.id} testIdPrefix="workspace-export" />
              </div>
            </section>

            <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h2 className="heading-section">最近课堂</h2>
                <Link
                  href="/capture"
                  className="text-[12px] font-medium text-primary hover:underline"
                >
                  新建采集
                </Link>
              </div>
              <div className="mt-3 space-y-2">
                {sessions.length === 0 ? (
                  <p className="rounded-xl bg-surface-muted/50 px-3 py-4 text-center text-[12px] text-fg-subtle">
                    还没有课堂记录。
                  </p>
                ) : (
                  sessions.slice(0, 5).map((item) => (
                    <Link
                      key={item.id}
                      href={buildSessionLink(item.id)}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/70 bg-white/75 px-3 py-2.5 transition hover:border-primary/35 dark:border-white/10 dark:bg-slate-800/70"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-fg">{item.title}</p>
                        <p className="truncate text-[11px] text-fg-subtle">
                          {item.courseName} · {formatDateTime(item.startedAt)}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-fg-subtle">
                        {item.noteBlockCount} 条
                      </span>
                    </Link>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
