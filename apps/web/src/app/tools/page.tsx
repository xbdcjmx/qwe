"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { useAppNav } from "@/components/NavigationStackProvider";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { ToolIcon } from "@/components/tool-icon";
import { Dialog } from "@/components/ui/dialog";
import { errorMessage, fetchDeviceHandoff, typedCall } from "@/lib/api";
import { filterRealCourses, normalizeCourseNameKey } from "@/lib/course-filters";
import { buildSessionLink } from "@/lib/session-link";
import {
  LEARNING_TOOL_MAP,
  LEARNING_TOOLS,
  MAX_HOME_PINNED_TOOLS,
  PINNED_TOOLS_EVENT,
  TOOL_CATEGORIES,
  readPinnedHomeToolIds,
  resetPinnedHomeToolIds,
  writePinnedHomeToolIds,
  type LearningToolItem,
  type ToolCategoryId,
} from "@/lib/tools-registry";
import type { Course, DeviceHandoffOut, SessionSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

type CategoryFilter = "all" | ToolCategoryId;

/** 页面组件：渲染学习工具center视图并管理页面交互状态。 */
export default function ToolsCenterPage() {
  const { navigateTo } = useAppNav();

  const [pinnedIds, setPinnedIds] = useState<string[]>(() => readPinnedHomeToolIds());
  const [editing, setEditing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("all");
  const [showTipBanner, setShowTipBanner] = useState(true);
  const [hintMsg, setHintMsg] = useState<{ text: string; href?: string; linkLabel?: string } | null>(null);
  const [handoff, setHandoff] = useState<DeviceHandoffOut | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteTitle, setQuickNoteTitle] = useState("");
  const [quickNoteCourse, setQuickNoteCourse] = useState("");
  const [quickNoteText, setQuickNoteText] = useState("");
  const [savingQuickNote, setSavingQuickNote] = useState(false);

  const realCourses = useMemo(() => filterRealCourses(courses), [courses]);
  const firstCourseId = realCourses[0]?.id ?? null;

  useEffect(() => {
    setPinnedIds(readPinnedHomeToolIds());
    const onSync = () => setPinnedIds(readPinnedHomeToolIds());
    window.addEventListener(PINNED_TOOLS_EVENT, onSync);
    window.addEventListener("storage", onSync);
    fetchDeviceHandoff().then(setHandoff).catch(() => null);
    typedCall<Course[]>("/courses")
      .then((list) => {
        if (Array.isArray(list)) setCourses(list);
      })
      .catch(() => null);
    return () => {
      window.removeEventListener(PINNED_TOOLS_EVENT, onSync);
      window.removeEventListener("storage", onSync);
    };
  }, []);

  const pinnedTools = useMemo(
    () =>
      pinnedIds
        .map((id) => LEARNING_TOOL_MAP[id])
        .filter((item): item is LearningToolItem => Boolean(item)),
    [pinnedIds],
  );

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleSections = useMemo(() => {
    return TOOL_CATEGORIES.filter(
      (cat) => activeCategory === "all" || cat.id === activeCategory,
    )
      .map((cat) => {
        const items = LEARNING_TOOLS.filter((tool) => {
          if (tool.category !== cat.id) return false;
          if (!normalizedQuery) return true;
          return (
            tool.label.toLowerCase().includes(normalizedQuery) ||
            tool.homeLabel.toLowerCase().includes(normalizedQuery) ||
            tool.description.toLowerCase().includes(normalizedQuery) ||
            tool.keywords.some((kw) => kw.toLowerCase().includes(normalizedQuery))
          );
        });
        return { category: cat, items };
      })
      .filter((sec) => sec.items.length > 0);
  }, [activeCategory, normalizedQuery]);

  /** 在工具箱页面顶部展示短暂提示消息并在超时后自动隐藏。 */
  function showTempHint(text: string, href?: string, linkLabel?: string) {
    setHintMsg({ text, href, linkLabel });
    window.setTimeout(() => {
      setHintMsg((prev) => (prev?.text === text ? null : prev));
    }, href ? 4500 : 2400);
  }

  /** 保存工具箱抽屉中输入的随手速记内容并刷新徽标统计。 */
  async function handleSaveQuickNote(e: React.FormEvent) {
    e.preventDefault();
    const content = quickNoteText.trim();
    if (!content || savingQuickNote) return;
    setSavingQuickNote(true);
    try {
      const allSessions = await typedCall<SessionSummary[]>("/sessions").catch(() => [] as SessionSummary[]);
      const explicitCourse = quickNoteCourse.trim();
      const targetCourseName = explicitCourse || "随手速记";
      let targetSessionId: string | undefined;

      if (explicitCourse) {
        const existing = allSessions.find(
          (s) =>
            normalizeCourseNameKey(s.courseName) === normalizeCourseNameKey(explicitCourse) &&
            s.sessionMode !== "meeting" &&
            s.sessionMode !== "assistant_cards" &&
            s.sessionMode !== "assistant_notes",
        );
        if (existing) {
          targetSessionId = existing.id;
        } else {
          const created = await typedCall<SessionSummary>("/sessions", {
            method: "POST",
            body: JSON.stringify({
              courseName: explicitCourse,
              title: quickNoteTitle.trim() || `${explicitCourse} · 速记`,
              deviceOrigin: "phone",
            }),
          });
          targetSessionId = created.id;
        }
      } else {
        const notebook = allSessions.find(
          (s) => s.courseName === "随手速记" && s.sessionMode !== "meeting",
        );
        if (notebook) {
          targetSessionId = notebook.id;
        } else {
          const created = await typedCall<SessionSummary>("/sessions", {
            method: "POST",
            body: JSON.stringify({
              courseName: "随手速记",
              title: "随手速记本",
              deviceOrigin: "phone",
            }),
          });
          targetSessionId = created.id;
        }
      }

      await typedCall(`/sessions/${targetSessionId}/quick-note`, {
        method: "POST",
        body: JSON.stringify({
          title: quickNoteTitle.trim() || undefined,
          text: content,
          atMs: 0,
        }),
      });
      setQuickNoteOpen(false);
      setQuickNoteTitle("");
      setQuickNoteText("");
      showTempHint(`已保存至「${targetCourseName}」`, buildSessionLink(targetSessionId), "立即查看");
    } catch (caught) {
      showTempHint(errorMessage(caught).message || "速记保存失败，请重试");
    } finally {
      setSavingQuickNote(false);
    }
  }

  /** 切换指定工具在首页快捷栏的固定/取消固定状态。 */
  function handleTogglePin(toolId: string) {
    if (pinnedSet.has(toolId)) {
      const next = pinnedIds.filter((id) => id !== toolId);
      setPinnedIds(writePinnedHomeToolIds(next));
      return;
    }
    if (pinnedIds.length >= MAX_HOME_PINNED_TOOLS) {
      showTempHint(`首页最多固定 ${MAX_HOME_PINNED_TOOLS} 项，请先点上方「−」移除一项再添加`);
      return;
    }
    const next = [...pinnedIds, toolId];
    setPinnedIds(writePinnedHomeToolIds(next));
  }

  /** 调整首页已固定工具的排列顺序（前移或后移）。 */
  function handleMovePinned(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= pinnedIds.length) return;
    const next = [...pinnedIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setPinnedIds(writePinnedHomeToolIds(next));
  }

  /** 结束工具排序编辑态并持久化用户的首页快捷入口配置。 */
  function handleFinishEditing() {
    if (pinnedIds.length === 0) {
      setPinnedIds(resetPinnedHomeToolIds());
      showTempHint("首页至少保留 1 项快捷入口，已恢复默认常用");
    }
    setEditing(false);
  }

  /** 将首页快捷工具固定列表恢复为系统默认推荐组合。 */
  function handleResetDefault() {
    setPinnedIds(resetPinnedHomeToolIds());
    showTempHint("已恢复默认首页常用（今日复习、传课件、随堂作业、拍板书）");
  }

  /** 响应工具卡片点击事件，打开对应快捷抽屉或导航至功能页。 */
  function handleOpenTool(tool: LearningToolItem) {
    if (editing) {
      handleTogglePin(tool.id);
      return;
    }
    if (tool.action === "quick-note") {
      setQuickNoteOpen(true);
      return;
    }
    if (tool.action === "report" && firstCourseId) {
      navigateTo(`/analytics?tab=course&courseId=${encodeURIComponent(firstCourseId)}`);
      return;
    }
    navigateTo(tool.href);
  }

  /** 获取工具箱卡片应展示的实时待办或统计角标数值。 */
  function getBadgeCount(tool: LearningToolItem): number {
    if (!handoff || !tool.badgeKey) return 0;
    if (tool.badgeKey === "dueFlashcards") return handoff.dueFlashcardCount || 0;
    if (tool.badgeKey === "openHomework") return handoff.openHomeworkCount || 0;
    return 0;
  }

  return (
    <AppShell
      active="home"
      title="学习工具中心"
      mobileBack={{ href: "/", label: "首页" }}
    >
      <div className="mx-auto max-w-2xl space-y-4 pb-10 pt-1 lg:max-w-4xl" data-testid="tools-center-page">
        {/* 1. 顶部搜索栏（对齐今日校园服务中心顶部检索体验） */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            data-testid="tools-search-input"
            placeholder="搜索工具，如 归档、双语、图谱、报告..."
            className="input-base h-10 w-full rounded-2xl pl-10 pr-9 text-[13.5px]"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清空工具搜索"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 z-10 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {/* 2. 可关闭轻量说明条 */}
        {showTipBanner ? (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-primary/8 px-3 py-2 text-[12px] text-primary dark:bg-primary/14">
            <span className="flex min-w-0 items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">点「编辑」自定义首页常用，新功能自动收录</span>
            </span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setShowTipBanner(false)}
              className="shrink-0 rounded-full p-0.5 text-primary/70 hover:text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {hintMsg ? (
          <div
            role="status"
            data-testid="tools-hint-banner"
            className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-[12px] font-medium text-amber-700 dark:text-amber-300"
          >
            <span className="min-w-0 truncate">{hintMsg.text}</span>
            {hintMsg.href ? (
              <Link
                href={hintMsg.href}
                className="shrink-0 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-800 dark:text-amber-200"
              >
                {hintMsg.linkLabel || "查看"}
              </Link>
            ) : null}
          </div>
        ) : null}

        {/* 3. 首页常用（最多固定 4 项，支持编辑增删与排序） */}
        <section
          data-testid="tools-pinned-section"
          className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[15px] font-semibold text-fg">首页常用</h2>
              <span className="text-[11.5px] text-fg-subtle tabular-nums">
                {pinnedTools.length}/{MAX_HOME_PINNED_TOOLS}
              </span>
            </div>

            {editing ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="tools-reset-default"
                  onClick={handleResetDefault}
                  className="pressable inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-[11.5px] font-medium text-fg-muted hover:text-fg"
                >
                  <RotateCcw className="h-3 w-3" />
                  恢复默认
                </button>
                <button
                  type="button"
                  data-testid="tools-edit-done"
                  onClick={handleFinishEditing}
                  className="liquid-glass-primary pressable rounded-full px-3 py-1 text-[12px] font-semibold"
                >
                  完成
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="tools-edit-toggle"
                onClick={() => setEditing(true)}
                className="pressable rounded-full bg-surface-muted px-3 py-1 text-[12px] font-medium text-primary transition hover:bg-primary/10"
              >
                编辑
              </button>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-4 gap-2">
            {pinnedTools.map((tool, idx) => {
              const badgeCount = getBadgeCount(tool);
              return (
                <div
                  key={tool.id}
                  data-testid={`tools-pinned-item-${tool.id}`}
                  className={cn(
                    "relative flex flex-col items-center rounded-2xl px-1 py-2 text-center transition",
                    editing ? "bg-surface-muted/55 ring-1 ring-primary/15" : "hover:bg-surface-muted/55",
                  )}
                >
                  {editing ? (
                    <button
                      type="button"
                      data-testid={`tools-unpin-${tool.id}`}
                      aria-label={`从首页移除 ${tool.label}`}
                      onClick={() => handleTogglePin(tool.id)}
                      className="absolute -right-1 -top-1 z-10 flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-white shadow-sm ring-2 ring-surface">
                        <Minus className="h-3 w-3" strokeWidth={2.6} />
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => handleOpenTool(tool)}
                    className="pressable flex w-full flex-col items-center gap-1.5"
                  >
                    <span
                      className={cn(
                        "relative flex h-11 w-11 items-center justify-center rounded-[14px]",
                        tool.iconClass,
                      )}
                    >
                      <ToolIcon iconKey={tool.iconKey} className="h-5 w-5" />
                      {!editing && badgeCount > 0 ? (
                        <span
                          className={cn(
                            "absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-semibold tabular-nums text-white",
                            tool.badgeBgClass || "bg-primary",
                          )}
                        >
                          {badgeCount}
                        </span>
                      ) : null}
                    </span>
                    <span className="w-full truncate text-[11.5px] font-medium text-fg">
                      {tool.homeLabel}
                    </span>
                  </button>

                  {editing ? (
                    <div className="mt-1.5 flex items-center justify-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        data-testid={`tools-move-left-${tool.id}`}
                        aria-label={`左移 ${tool.label}`}
                        onClick={() => handleMovePinned(idx, -1)}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-fg-muted shadow-xs ring-1 ring-stroke/55 disabled:opacity-30"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pinnedTools.length - 1}
                        data-testid={`tools-move-right-${tool.id}`}
                        aria-label={`右移 ${tool.label}`}
                        onClick={() => handleMovePinned(idx, 1)}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-fg-muted shadow-xs ring-1 ring-stroke/55 disabled:opacity-30"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}

            {editing &&
              Array.from({ length: Math.max(0, MAX_HOME_PINNED_TOOLS - pinnedTools.length) }).map(
                (_, idx) => (
                  <div
                    key={`empty-slot-${idx}`}
                    className="flex min-h-[84px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-stroke/80 bg-surface-muted/30 px-1 py-2 text-center text-fg-subtle"
                  >
                    <Plus className="h-4 w-4 opacity-50" />
                    <span className="text-[10.5px]">待添加</span>
                  </div>
                ),
              )}
          </div>
        </section>

        {/* 4. 分类锚点筛选胶囊（带右侧渐隐遮罩提示横向可滑） */}
        <ScrollFadeStrip testId="tools-category-pills" fadeRightPx={42}>
          <button
            type="button"
            onClick={() => setActiveCategory("all")}
            className={cn(
              "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition",
              activeCategory === "all"
                ? "border border-primary/50 bg-primary/12 text-primary dark:bg-primary/18"
                : "bg-surface text-fg-muted shadow-xs hover:text-fg dark:ring-1 dark:ring-white/10",
            )}
          >
            全部 ({LEARNING_TOOLS.length})
          </button>
          {TOOL_CATEGORIES.map((cat) => {
            const count = LEARNING_TOOLS.filter((t) => t.category === cat.id).length;
            const selected = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-testid={`tools-cat-pill-${cat.id}`}
                onClick={() => setActiveCategory(cat.id)}
                className={cn(
                  "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition",
                  selected
                    ? "border border-primary/50 bg-primary/12 text-primary dark:bg-primary/18"
                    : "bg-surface text-fg-muted shadow-xs hover:text-fg dark:ring-1 dark:ring-white/10",
                )}
              >
                {cat.shortLabel} ({count})
              </button>
            );
          })}
        </ScrollFadeStrip>

        {/* 5. 按学习闭环 4 分区 × 4 列清爽图标网格 */}
        {visibleSections.length === 0 ? (
          <div className="rounded-[22px] bg-surface px-6 py-12 text-center shadow-[var(--sp-shadow-card)]">
            <p className="text-[14px] font-medium text-fg">未找到匹配的学习工具</p>
            <p className="mt-1 text-[12px] text-fg-subtle">
              试试搜索「归档」「双语」「图谱」「闪卡」或清空筛选
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleSections.map(({ category, items }) => (
              <section
                key={category.id}
                data-testid={`tools-section-${category.id}`}
                className="rounded-[22px] bg-surface p-4 shadow-[var(--sp-shadow-card)]"
              >
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h3 className="text-[14.5px] font-semibold text-fg">
                    {category.label}
                    <span className="ml-1.5 text-[12px] font-normal text-fg-subtle">
                      ({items.length})
                    </span>
                  </h3>
                  <span className="hidden text-[11.5px] text-fg-subtle sm:inline">
                    {category.description}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-5">
                  {items.map((tool) => {
                    const isPinned = pinnedSet.has(tool.id);
                    const badgeCount = getBadgeCount(tool);
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        data-testid={`tools-item-${tool.id}`}
                        onClick={() => handleOpenTool(tool)}
                        className={cn(
                          "group pressable relative flex flex-col items-center gap-1.5 rounded-2xl px-1 py-2 text-center transition",
                          editing && isPinned
                            ? "bg-primary/6 ring-1 ring-primary/25"
                            : "hover:bg-surface-muted/60 active:scale-[0.97]",
                        )}
                      >
                        {editing ? (
                          <span
                            className={cn(
                              "absolute right-1.5 top-1 flex h-[18px] w-[18px] items-center justify-center rounded-full text-white shadow-xs",
                              isPinned ? "bg-emerald-500" : "bg-primary",
                            )}
                          >
                            {isPinned ? (
                              <Check className="h-3 w-3" strokeWidth={2.6} />
                            ) : (
                              <Plus className="h-3 w-3" strokeWidth={2.6} />
                            )}
                          </span>
                        ) : null}

                        <span
                          className={cn(
                            "relative flex h-12 w-12 items-center justify-center rounded-[15px] transition-transform group-hover:scale-[1.03]",
                            tool.iconClass,
                          )}
                        >
                          <ToolIcon iconKey={tool.iconKey} className="h-[22px] w-[22px]" />
                          {!editing && badgeCount > 0 ? (
                            <span
                              className={cn(
                                "absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-semibold tabular-nums text-white",
                                tool.badgeBgClass || "bg-primary",
                              )}
                            >
                              {badgeCount}
                            </span>
                          ) : null}
                        </span>
                        <span className="w-full truncate text-[12px] font-medium leading-tight text-fg">
                          {tool.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <Dialog
        open={quickNoteOpen}
        onClose={() => setQuickNoteOpen(false)}
        title="随手速记"
        description="快速记下灵感、定理或公式片段，留空课程自动存入独立「随手速记本」"
        placement="bottom"
        testId="tools-quick-note-dialog"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickNoteOpen(false)}
              className="liquid-glass-action"
            >
              取消
            </button>
            <button
              type="button"
              onClick={(e) => void handleSaveQuickNote(e)}
              disabled={savingQuickNote || !quickNoteText.trim()}
              className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {savingQuickNote ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingQuickNote ? "保存中…" : "保存速记"}
            </button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSaveQuickNote(e)} className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block text-[12.5px] text-fg-muted">
              标题（可选）
              <input
                value={quickNoteTitle}
                onChange={(e) => setQuickNoteTitle(e.target.value)}
                placeholder="输入笔记标题（选填）"
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              所属课程（可选）
              <input
                value={quickNoteCourse}
                onChange={(e) => setQuickNoteCourse(e.target.value)}
                placeholder="留空存入独立「随手速记本」"
                list="tools-quick-note-courses"
                className="input-base mt-1"
              />
              <datalist id="tools-quick-note-courses">
                {realCourses.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </label>
          </div>
          <label className="block text-[12.5px] text-fg-muted">
            笔记正文（支持 Markdown 与 $LaTeX$ 公式）
            <textarea
              rows={4}
              value={quickNoteText}
              onChange={(e) => setQuickNoteText(e.target.value)}
              data-autofocus
              placeholder="输入想记录的核心结论、公式或待办想法…"
              className="input-base mt-1 min-h-[110px]"
            />
          </label>
        </form>
      </Dialog>
    </AppShell>
  );
}
