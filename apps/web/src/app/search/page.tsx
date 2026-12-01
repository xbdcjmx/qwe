"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Search, Trash2, X } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import {
  UNIFIED_SEARCH_TYPES,
  UnifiedSearchResults,
} from "@/components/unified-search-results";
import { typedCall, type UnifiedSearchType } from "@/lib/api";
import { filterRealCourses } from "@/lib/course-filters";
import type { Course } from "@/lib/types";
import { cn } from "@/lib/utils";

const HISTORY_KEY = "scholarpulse_recent_searches_v1";
const MAX_HISTORY = 8;

/** 读取recentsearches。 */
function readRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, MAX_HISTORY)
      : [];
  } catch {
    return [];
  }
}

/** 保存recent全局搜索。 */
function saveRecentSearch(q: string): string[] {
  const clean = q.trim();
  if (!clean || typeof window === "undefined") return readRecentSearches();
  const next = [clean, ...readRecentSearches().filter((x) => x !== clean)].slice(0, MAX_HISTORY);
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

/** 页面组件：渲染global全局搜索视图并管理页面交互状态。 */
export default function GlobalSearchPage() {
  const [query, setQuery] = useState("");
  const [activeType, setActiveType] = useState<UnifiedSearchType | "all">("all");
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesExpanded, setCoursesExpanded] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setHistory(readRecentSearches());
    typedCall<Course[]>("/courses?includeArchived=true")
      .then((res) => setCourses(Array.isArray(res) ? res : []))
      .catch(() => null);

    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("q") || "";
      const t = params.get("type") || "";
      const cid = params.get("courseId") || "";
      if (q) {
        setQuery(q);
        setHistory(saveRecentSearch(q));
      }
      if (t && UNIFIED_SEARCH_TYPES.some((item) => item.id === t)) {
        setActiveType(t as UnifiedSearchType);
      }
      if (cid) setSelectedCourseId(cid);
    } catch {
      // Ignore URL parse restrictions
    }

    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(focusTimer);
  }, []);

  const realCourses = useMemo(() => filterRealCourses(courses), [courses]);
  const activeCourses = useMemo(
    () => (coursesExpanded ? realCourses : realCourses.slice(0, 12)),
    [coursesExpanded, realCourses],
  );
  const activeTypeMeta = useMemo(
    () => UNIFIED_SEARCH_TYPES.find((item) => item.id === activeType) ?? null,
    [activeType],
  );

  /** 提交搜索关键词表单、记录搜索历史并执行统一检索。 */
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    setHistory(saveRecentSearch(clean));
    try {
      const params = new URLSearchParams();
      params.set("q", clean);
      if (selectedCourseId) params.set("courseId", selectedCourseId);
      if (activeType !== "all") params.set("type", activeType);
      window.history.replaceState({}, "", `/search?${params.toString()}`);
    } catch {
      // Ignore history errors
    }
  }

  /** 点击历史搜索标签后快速回填关键词并触发检索。 */
  function handlePickHistory(term: string) {
    setQuery(term);
    setHistory(saveRecentSearch(term));
  }

  /** 清空本地缓存的最近搜索历史记录。 */
  function handleClearHistory() {
    setHistory([]);
    try {
      window.localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Ignore
    }
  }

  return (
    <AppShell
      active="notes"
      title="全局搜索"
      mobileBack={{ href: "/", label: "首页" }}
    >
      <div className="page-focus space-y-4 pb-8" data-testid="global-search-page">
        {/* 1. 顶部液态玻璃搜索框 */}
        <form onSubmit={handleSubmit} className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
            <input
              ref={inputRef}
              type="search"
              data-testid="global-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                activeTypeMeta
                  ? `在「${activeTypeMeta.label}」中搜索关键词、公式或标题…`
                  : "搜笔记、课堂标题、课件全文、录音逐字稿、闪卡、术语…"
              }
              className="liquid-glass-pill h-11 w-full rounded-full pl-10 pr-10 text-[14px] text-fg placeholder:text-fg-subtle outline-none transition focus:ring-2 focus:ring-primary/25"
            />
            {query ? (
              <button
                type="button"
                aria-label="清空搜索"
                data-testid="global-search-clear"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="pressable absolute right-1.5 top-1/2 z-10 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-fg-subtle hover:bg-surface-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {/* 课程范围筛选（无原生 <select>，带右侧渐隐遮罩） */}
          {activeCourses.length > 0 ? (
            <ScrollFadeStrip testId="global-search-course-pills" innerClassName="gap-1.5 pb-0.5" fadeRightPx={36}>
              <button
                type="button"
                data-testid="global-search-course-all"
                onClick={() => setSelectedCourseId("")}
                className={cn(
                  "pressable min-h-[30px] shrink-0 rounded-full px-3 text-[11.5px] font-medium transition",
                  selectedCourseId === ""
                    ? "bg-fg text-surface"
                    : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
                )}
              >
                全部课程
              </button>
              {activeCourses.map((course) => (
                <button
                  key={course.id}
                  type="button"
                  data-testid={`global-search-course-${course.id}`}
                  onClick={() => setSelectedCourseId(course.id)}
                  className={cn(
                    "pressable min-h-[30px] max-w-[136px] shrink-0 truncate rounded-full px-3 text-[11.5px] font-medium transition",
                    selectedCourseId === course.id
                      ? "bg-fg text-surface"
                      : "border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/10",
                  )}
                >
                  {course.name}
                </button>
              ))}
              {realCourses.length > 12 ? (
                <button
                  type="button"
                  onClick={() => setCoursesExpanded((v) => !v)}
                  className="pressable min-h-[30px] shrink-0 rounded-full border border-stroke/70 bg-surface-muted px-3 text-[11.5px] font-medium text-primary"
                >
                  {coursesExpanded ? "收起" : `全部 ${realCourses.length} 门`}
                </button>
              ) : null}
            </ScrollFadeStrip>
          ) : null}

          {activeTypeMeta ? (
            <div className="flex items-center gap-2 px-1 text-[11.5px] text-primary">
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-medium">
                已限定范围：{activeTypeMeta.label}
                <button
                  type="button"
                  aria-label="取消范围限定"
                  onClick={() => setActiveType("all")}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-primary/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
              <span className="text-fg-subtle">输入关键词立即检索</span>
            </div>
          ) : null}
        </form>

        {/* 2. 未输入时展示 5 大覆盖维度 + 最近搜索记录 */}
        {!query.trim() ? (
          <div className="space-y-4">
            <section className="liquid-glass-card p-4">
              <h2 className="text-[13.5px] font-semibold text-fg">一框覆盖 5 类学习资产</h2>
              <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                输入任意公式、概念、定理或老师口头原话，自动按类型分组并直达对应页码与音频时间点
              </p>
              <div className="mt-3 grid grid-cols-5 gap-1.5">
                {UNIFIED_SEARCH_TYPES.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveType(item.id);
                        inputRef.current?.focus();
                      }}
                      className={cn(
                        "pressable flex flex-col items-center justify-center rounded-2xl border px-1.5 py-2.5 text-center transition",
                        activeType === item.id
                          ? "border-primary bg-primary/8"
                          : "border-stroke/60 bg-surface/90 hover:border-primary/35",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-flex h-8 w-8 items-center justify-center rounded-xl",
                          item.badgeClass,
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="mt-1.5 text-[11px] font-medium text-fg">
                        {item.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {history.length > 0 ? (
              <section className="liquid-glass-card p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                    <Clock className="h-3.5 w-3.5 text-fg-subtle" />
                    <span>最近搜索</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="pressable inline-flex min-h-[30px] items-center gap-1 rounded-full px-2 text-[11.5px] text-fg-subtle hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>清空</span>
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {history.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => handlePickHistory(term)}
                      className="pressable min-h-[32px] rounded-full border border-stroke/70 bg-surface px-3 text-[12px] text-fg-muted hover:border-primary/40 hover:text-fg"
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          /* 3. 实时分组检索结果 */
          <UnifiedSearchResults
            query={query}
            courseId={selectedCourseId || undefined}
            activeType={activeType}
            onActiveTypeChange={setActiveType}
            limitPerType={15}
            onResultNavigate={() => setHistory(saveRecentSearch(query))}
          />
        )}
      </div>
    </AppShell>
  );
}
