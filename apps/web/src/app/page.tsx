"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  AudioLines,
  CalendarClock,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  LayoutGrid,
  Loader2,
  LogIn,
  MapPin,
  Mic,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import type { OnboardingProgress } from "@/components/first-run-onboarding";
import { OfflineStatusBanner } from "@/components/offline-status-banner";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { SwipeableSessionRow } from "@/components/swipeable-session-row";
import { ToolIcon } from "@/components/tool-icon";
import { Dialog } from "@/components/ui/dialog";
import { SessionListSkeleton } from "@/components/ui/skeleton";
import { useAppNav } from "@/components/NavigationStackProvider";
import { getAuthSession } from "@/lib/auth-session";
import { readOnboardingTourSeen } from "@/lib/onboarding-state";
import {
  filterRealCourses,
  isHomeworkContainerSession,
  normalizeCourseNameKey,
} from "@/lib/course-filters";
import { buildSessionLink } from "@/lib/session-link";

const OnboardingSpotlightTour = dynamic(
  () => import("@/components/first-run-onboarding").then((mod) => mod.OnboardingSpotlightTour),
  { ssr: false },
);
const ReviewQueueDrawer = dynamic(
  () => import("@/components/review-queue-drawer").then((mod) => mod.ReviewQueueDrawer),
  { ssr: false },
);
const UnifiedSearchResults = dynamic(
  () => import("@/components/unified-search-results").then((mod) => mod.UnifiedSearchResults),
  { ssr: false },
);
const DeleteConfirmDialog = dynamic(
  () => import("@/components/ui/delete-confirm-dialog").then((mod) => mod.DeleteConfirmDialog),
  { ssr: false },
);
import {
  fetchCurrentWeeklyReport,
  fetchDeviceHandoff,
  fetchTimetableCurrent,
  errorMessage,
  startAutopilot,
  typedCall,
  updateWeeklyReportHome,
  type WeeklyDigestOut,
} from "@/lib/api";
import {
  DEFAULT_HOME_PINNED_TOOL_IDS,
  LEARNING_TOOL_MAP,
  PINNED_TOOLS_EVENT,
  readPinnedHomeToolIds,
  type LearningToolItem,
} from "@/lib/tools-registry";
import { cn, formatMinutesCountdown } from "@/lib/utils";
import type {
  DeviceHandoffOut,
  Course,
  SessionSummary,
  TimetableCurrentOut,
} from "@/lib/types";

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const AURORA_HIDDEN_KEY = "scholarpulse_home_aurora_hidden_v1";

/** 页面组件：渲染首页视图并管理页面交互状态。 */
export default function HomePage() {
  const router = useRouter();
  const { navigateTo } = useAppNav();

  const [timetableCurrent, setTimetableCurrent] = useState<TimetableCurrentOut | null>(null);
  const [handoff, setHandoff] = useState<DeviceHandoffOut | null>(null);
  const [weeklyDigest, setWeeklyDigest] = useState<WeeklyDigestOut | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [authBannerDismissed, setAuthBannerDismissed] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourInitialStep, setTourInitialStep] = useState(0);
  const [auroraCollapsed, setAuroraCollapsed] = useState(false);
  const [pinnedToolIds, setPinnedToolIds] = useState<string[]>(() => [...DEFAULT_HOME_PINNED_TOOL_IDS]);
  const [activeCourseId, setActiveCourseId] = useState<string>("all");
  const [coursesExpanded, setCoursesExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRevealed, setSearchRevealed] = useState(false);
  const [pullOffset, setPullOffset] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const touchStartYRef = useRef<number | null>(null);
  const pullActiveRef = useRef(false);

  const [reviewDrawerOpen, setReviewDrawerOpen] = useState(false);
  const [reviewSessionTarget, setReviewSessionTarget] = useState<string | undefined>(undefined);
  const [swipedSessionId, setSwipedSessionId] = useState<string | null>(null);
  const [actionSheetSession, setActionSheetSession] = useState<SessionSummary | null>(null);
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<SessionSummary | null>(null);
  const [uploadNotice, setUploadNotice] = useState<{ text: string; href?: string; linkLabel?: string } | null>(null);
  const [startingAutopilot, setStartingAutopilot] = useState(false);
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteTitle, setQuickNoteTitle] = useState("");
  const [quickNoteText, setQuickNoteText] = useState("");
  const [quickNoteCourse, setQuickNoteCourse] = useState("");
  const [savingQuickNote, setSavingQuickNote] = useState(false);

  const todayHeaderLabel = useMemo(() => {
    const now = new Date();
    const weekday = WEEKDAY_ZH[now.getDay()] || "今日";
    if (timetableCurrent?.currentWeek && timetableCurrent.currentWeek > 0) {
      return `${weekday} · 第${timetableCurrent.currentWeek}周`;
    }
    return `${weekday} · ${now.getMonth() + 1}月${now.getDate()}日`;
  }, [timetableCurrent?.currentWeek]);

  /** 切换首页顶部状态卡片的展开/收起状态并持久化到本地存储。 */
  function handleToggleAuroraCollapsed(nextCollapsed: boolean) {
    setAuroraCollapsed(nextCollapsed);
    try {
      if (nextCollapsed) {
        window.localStorage.setItem(AURORA_HIDDEN_KEY, "1");
      } else {
        window.localStorage.removeItem(AURORA_HIDDEN_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  /** 从当前或下一节课程一键启动沉浸式课堂采集并跳转录音页。 */
  async function handleStartAutopilot(slotId?: string) {
    if (!slotId) {
      router.push("/capture");
      return;
    }
    setStartingAutopilot(true);
    try {
      const res = await startAutopilot({ slotId, deviceOrigin: "phone" });
      router.push(`/capture?sessionId=${encodeURIComponent(res.session.id)}`);
    } catch (error) {
      setUploadNotice({ text: errorMessage(error).message });
    } finally {
      setStartingAutopilot(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let tourAutoTimer: number | undefined;
    const hasAuthSession = Boolean(getAuthSession()?.token);
    setSignedIn(hasAuthSession);

    try {
      const params = new URLSearchParams(window.location.search);
      let mutated = false;
      if (params.get("quickNote") === "1") {
        setQuickNoteOpen(true);
        params.delete("quickNote");
        mutated = true;
      }
      if (params.get("tour") === "1") {
        setTourInitialStep(0);
        setTourOpen(true);
        params.delete("tour");
        mutated = true;
      }
      if (mutated) {
        const nextQuery = params.toString();
        window.history.replaceState({}, "", nextQuery ? `/?${nextQuery}` : "/");
      }
    } catch {
      // Ignore history restrictions
    }

    const ttPromise = fetchTimetableCurrent()
      .then((res) => {
        if (!cancelled) setTimetableCurrent(res);
        return res;
      })
      .catch(() => null);
    const hfPromise = fetchDeviceHandoff()
      .then((res) => {
        if (!cancelled) setHandoff(res);
        return res;
      })
      .catch(() => null);
    const wkPromise = fetchCurrentWeeklyReport("last")
      .then((res) => {
        if (!cancelled) setWeeklyDigest(res);
        return res;
      })
      .catch(() => null);
    const coursesPromise = typedCall<Course[]>("/courses")
      .then((res) => {
        const list = Array.isArray(res) ? res : [];
        if (!cancelled) setCourses(list);
        return list;
      })
      .catch(() => [] as Course[]);
    const sessionsPromise = typedCall<SessionSummary[]>("/sessions")
      .then((res) => {
        const list = Array.isArray(res) ? res : [];
        if (!cancelled) setSessions(list);
        return list;
      })
      .catch(() => [] as SessionSummary[])
      .finally(() => {
        if (!cancelled) setSessionsLoaded(true);
      });

    if (!readOnboardingTourSeen()) {
      void Promise.all([ttPromise, hfPromise, wkPromise, coursesPromise, sessionsPromise]).then(
        ([tt, hf, wk, coursesList, sessionsList]) => {
          if (cancelled) return;
          const nonAssistantSessions = sessionsList.filter(
            (s) => s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes",
          );
          const isBrandNewEmptyWorkspace =
            coursesList.length === 0 &&
            nonAssistantSessions.length === 0 &&
            !tt?.currentSlot &&
            !tt?.nextSlot &&
            (tt?.todaySlots?.length ?? 0) === 0 &&
            (hf?.dueFlashcardCount ?? 0) === 0 &&
            (hf?.openHomeworkCount ?? 0) === 0 &&
            !wk?.showOnHome;

          if (isBrandNewEmptyWorkspace && !readOnboardingTourSeen()) {
            tourAutoTimer = window.setTimeout(() => {
              if (!cancelled) {
                setTourInitialStep(0);
                setTourOpen(true);
              }
            }, 220);
          }
        },
      );
    }

    try {
      setAuroraCollapsed(window.localStorage.getItem(AURORA_HIDDEN_KEY) === "1");
    } catch {
      // Ignore storage access errors
    }

    // 同步自定义首页常用工具
    setPinnedToolIds(readPinnedHomeToolIds());
    const onPinnedChange = () => setPinnedToolIds(readPinnedHomeToolIds());
    window.addEventListener(PINNED_TOOLS_EVENT, onPinnedChange);
    window.addEventListener("storage", onPinnedChange);

    return () => {
      cancelled = true;
      if (tourAutoTimer !== undefined) window.clearTimeout(tourAutoTimer);
      window.removeEventListener(PINNED_TOOLS_EVENT, onPinnedChange);
      window.removeEventListener("storage", onPinnedChange);
    };
  }, []);

  // 首页顶部下拉刷新（不再抢占手势强弹软键盘，搜索由右上角胶囊主动展开）
  const [refreshingHome, setRefreshingHome] = useState(false);

  /** 手动刷新首页课表、最近课堂与待办统计数据。 */
  async function refreshHomeData() {
    if (refreshingHome) return;
    setRefreshingHome(true);
    try {
      const [tt, hf, wk, cList, sList] = await Promise.all([
        fetchTimetableCurrent().catch(() => null),
        fetchDeviceHandoff().catch(() => null),
        fetchCurrentWeeklyReport("last").catch(() => null),
        typedCall<Course[]>("/courses").catch(() => null),
        typedCall<SessionSummary[]>("/sessions").catch(() => null),
      ]);
      if (tt) setTimetableCurrent(tt);
      if (hf) setHandoff(hf);
      if (wk) setWeeklyDigest(wk);
      if (Array.isArray(cList)) setCourses(cList);
      if (Array.isArray(sList)) setSessions(sList);
      setUploadNotice({ text: "已刷新今日课表与最新记录" });
      window.setTimeout(() => setUploadNotice((cur) => (cur?.text === "已刷新今日课表与最新记录" ? null : cur)), 2000);
    } finally {
      setRefreshingHome(false);
    }
  }

  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (window.scrollY <= 2 && e.touches.length === 1) {
        touchStartYRef.current = e.touches[0].clientY;
        pullActiveRef.current = true;
      } else {
        touchStartYRef.current = null;
        pullActiveRef.current = false;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pullActiveRef.current || touchStartYRef.current === null || e.touches.length !== 1) return;
      if (window.scrollY > 2) {
        pullActiveRef.current = false;
        setPullOffset(0);
        return;
      }
      const delta = e.touches[0].clientY - touchStartYRef.current;
      if (delta > 12) {
        const damped = Math.min(72, Math.round(delta * 0.45));
        setPullOffset(damped);
      } else {
        setPullOffset(0);
      }
    };
    const onTouchEnd = () => {
      if (pullActiveRef.current) {
        setPullOffset((prev) => {
          if (prev >= 48) void refreshHomeData();
          return 0;
        });
      }
      touchStartYRef.current = null;
      pullActiveRef.current = false;
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  useEffect(() => {
    if (searchRevealed) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
  }, [searchRevealed]);

  /** 提交首页顶部搜索框关键词并跳转至全局搜索结果页。 */
  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    router.push(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
  }

  /** 快速保存随手速记文本内容并触发首页数据刷新。 */
  async function handleSaveQuickNote(e: React.FormEvent) {
    e.preventDefault();
    const content = quickNoteText.trim();
    if (!content || savingQuickNote) return;
    setSavingQuickNote(true);
    try {
      let targetSessionId: string | undefined;
      const explicitCourse = quickNoteCourse.trim();
      const chosenCourseName = explicitCourse || "随手速记";

      if (explicitCourse) {
        const existing = visibleSessions.find(
          (s) =>
            normalizeCourseNameKey(s.courseName) === normalizeCourseNameKey(explicitCourse) &&
            s.sessionMode !== "meeting",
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
          setSessions((prev) => [created, ...prev]);
          targetSessionId = created.id;
        }
      } else {
        // 未指定课程时统一收入独立「随手速记本」，避免混入最近无关的课堂录音
        const notebook = sessions.find(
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
          setSessions((prev) => [created, ...prev]);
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

      const refreshed = await typedCall<SessionSummary[]>("/sessions").catch(() => null);
      if (Array.isArray(refreshed)) setSessions(refreshed);
      setQuickNoteOpen(false);
      setQuickNoteTitle("");
      setQuickNoteText("");
      setUploadNotice({
        text: `已保存至「${chosenCourseName}」`,
        href: buildSessionLink(targetSessionId),
        linkLabel: "立即查看",
      });
      window.setTimeout(() => setUploadNotice(null), 4500);
    } catch (err) {
      setUploadNotice({ text: errorMessage(err).message || "速记保存失败，请重试" });
    } finally {
      setSavingQuickNote(false);
    }
  }

  const realCourses = useMemo(() => filterRealCourses(courses), [courses]);

  const visibleSessions = sessions.filter(
    (s) =>
      s.sessionMode !== "assistant_cards" &&
      s.sessionMode !== "assistant_notes" &&
      !isHomeworkContainerSession(s),
  );

  const activeCourseObj = realCourses.find((c) => c.id === activeCourseId) ?? null;

  const filteredSessions = visibleSessions.filter((s) => {
    if (activeCourseId !== "all") {
      const sameId = s.courseId === activeCourseId;
      const sameName =
        activeCourseObj &&
        normalizeCourseNameKey(s.courseName) === normalizeCourseNameKey(activeCourseObj.name);
      if (!sameId && !sameName) return false;
    }
    if (searchQuery.trim()) {
      return (
        s.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.courseName.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }
    return true;
  });

  const currentSlot = timetableCurrent?.currentSlot;
  const nextSlot = timetableCurrent?.nextSlot;
  const minutesToNext = timetableCurrent?.minutesToNext;
  const todaySlotCount = timetableCurrent?.todaySlots?.length ?? 0;

  const onboardingProgress = useMemo<OnboardingProgress>(
    () => ({
      hasTimetable:
        courses.length > 0 || Boolean(currentSlot || nextSlot || todaySlotCount > 0),
      hasSession: visibleSessions.length > 0,
      hasAiNotes: visibleSessions.some((s) => (s.noteBlockCount || 0) > 0),
      firstSessionId: visibleSessions[0]?.id ?? null,
    }),
    [courses.length, currentSlot, nextSlot, todaySlotCount, visibleSessions],
  );

  const totalNeedsReviewCount = useMemo(() => {
    const fromSessions = visibleSessions.reduce((acc, s) => acc + (s.needsReviewCount || 0), 0);
    return Math.max(fromSessions, handoff?.pendingReviewCount ?? 0);
  }, [handoff?.pendingReviewCount, visibleSessions]);

  const reviewSessionId =
    reviewSessionTarget ||
    handoff?.sessionId ||
    visibleSessions.find((s) => (s.needsReviewCount || 0) > 0)?.id ||
    visibleSessions[0]?.id;

  const pinnedTools = useMemo(
    () =>
      pinnedToolIds
        .map((id) => LEARNING_TOOL_MAP[id])
        .filter((item): item is LearningToolItem => Boolean(item))
        .slice(0, 4),
    [pinnedToolIds],
  );

  /** 处理首页固定工具入口点击，支持打开抽屉或路由跳转。 */
  function handleToolClick(tool: LearningToolItem) {
    if (tool.action === "quick-note") {
      setQuickNoteOpen(true);
      return;
    }
    if (tool.action === "report") {
      const targetCourse = activeCourseId !== "all" ? activeCourseId : courses[0]?.id;
      navigateTo(
        targetCourse ? `/report?courseId=${encodeURIComponent(targetCourse)}` : "/report",
      );
      return;
    }
    navigateTo(tool.href);
  }

  /** 根据作业、闪卡与冲刺统计返回指定工具入口的未完成角标数量。 */
  function getToolBadge(tool: LearningToolItem): number {
    if (!handoff || !tool.badgeKey) return 0;
    if (tool.badgeKey === "dueFlashcards") return handoff.dueFlashcardCount || 0;
    if (tool.badgeKey === "openHomework") return handoff.openHomeworkCount || 0;
    return 0;
  }

  return (
    <AppShell active="home" title="首页">
      <div className="mx-auto max-w-2xl space-y-3.5 pb-8 pt-1 lg:max-w-4xl lg:space-y-4 lg:pt-2">
        {/* 1. 极简顶栏（日期/周次 + 快捷搜索触发，保留下拉展开手势） */}
        <header
          data-testid="home-top-bar"
          className="flex items-center justify-between gap-2 px-0.5 pt-0.5"
        >
          <div className="flex min-w-0 items-center gap-2">
            <h2
              suppressHydrationWarning
              className="truncate text-[16px] font-semibold tracking-tight text-fg sm:text-[17px]"
            >
              {todayHeaderLabel}
            </h2>
            {currentSlot ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                上课中
              </span>
            ) : null}
          </div>
          <button
            type="button"
            data-testid="home-search-toggle"
            aria-label="展开搜索"
            onClick={() => setSearchRevealed((prev) => !prev)}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 text-[12.5px] font-medium text-fg-muted shadow-[var(--sp-shadow-card)] transition hover:text-primary"
          >
            <Search className="h-3.5 w-3.5" />
            <span>搜索</span>
          </button>
        </header>

        {/* 离线状态与待上传队列细提示条（联网且队列为 0 时完全不占空间） */}
        <OfflineStatusBanner />

        {/* 下拉刷新轻提示（平时完全隐藏，不占空间） */}
        {pullOffset > 10 || refreshingHome ? (
          <div
            className="flex items-center justify-center overflow-hidden transition-all duration-150"
            style={{
              height: `${refreshingHome ? 34 : Math.min(36, pullOffset)}px`,
              opacity: refreshingHome ? 1 : Math.min(1, pullOffset / 40),
            }}
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/85 px-3 py-1 text-[11.5px] font-medium text-fg-subtle backdrop-blur-md">
              <Loader2 className={cn("h-3 w-3", refreshingHome && "animate-spin")} />
              <span>{refreshingHome ? "正在刷新最新数据…" : pullOffset >= 48 ? "松手立即刷新" : "下拉刷新首页"}</span>
            </span>
          </div>
        ) : null}

        {/* 展开的液态玻璃搜索胶囊 + 实时 5 类全局分组结果 */}
        {searchRevealed ? (
          <div className="space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
            <form
              onSubmit={handleSearchSubmit}
              data-testid="home-search-form"
              className="flex items-center gap-2"
            >
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                <input
                  ref={searchInputRef}
                  type="search"
                  data-testid="home-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜笔记、课件全文、录音逐字稿、闪卡、术语"
                  className="liquid-glass-pill h-10 w-full rounded-full pl-11 pr-20 text-[13.5px] text-fg placeholder:text-fg-subtle outline-none transition focus:ring-2 focus:ring-primary/20 lg:h-11"
                />
                {searchQuery.trim() ? (
                  <div className="absolute right-1.5 top-1/2 z-10 flex -translate-y-1/2 items-center gap-1">
                    <button
                      type="button"
                      aria-label="清空搜索"
                      data-testid="home-search-clear"
                      onClick={() => setSearchQuery("")}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-fg-subtle hover:bg-white/60 hover:text-fg"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="submit"
                      aria-label="进入全局搜索页"
                      className="liquid-glass-primary pressable flex h-7 w-7 items-center justify-center rounded-full"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                data-testid="home-search-cancel"
                onClick={() => {
                  setSearchQuery("");
                  setSearchRevealed(false);
                }}
                className="pressable shrink-0 rounded-full px-2.5 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10"
              >
                取消
              </button>
            </form>

            {searchQuery.trim() ? (
              <div
                data-testid="home-unified-search-panel"
                className="liquid-glass-card p-3.5 sm:p-4"
              >
                <UnifiedSearchResults
                  query={searchQuery}
                  compact
                  limitPerType={4}
                  fullPageHref={`/search?q=${encodeURIComponent(searchQuery.trim())}`}
                  onResultNavigate={() => setSearchRevealed(false)}
                />
              </div>
            ) : (
              <div className="flex items-center justify-between px-1 text-[11.5px] text-fg-subtle">
                <span>支持一次搜遍：笔记 · 课件全文 · 逐字稿 · 闪卡 · 术语</span>
                <Link
                  href="/search"
                  data-testid="home-open-full-search"
                  className="shrink-0 font-medium text-primary hover:underline"
                >
                  高级搜索
                </Link>
              </div>
            )}
          </div>
        ) : null}

        {signedIn === false && !authBannerDismissed ? (
          <div
            data-testid="home-auth-banner"
            className="liquid-glass-card flex items-center justify-between gap-3 px-4 py-3"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <LogIn className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-fg">
                  登录账号，开启多端云同步
                </p>
                <p className="truncate text-[11.5px] text-fg-muted">
                  登录后可同步课表、课堂笔记、闪卡与 AI 模型配置
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Link
                href="/settings"
                className="liquid-glass-primary pressable inline-flex min-h-[32px] items-center rounded-full px-3 text-[12px] font-semibold"
              >
                去登录
              </Link>
              <button
                type="button"
                aria-label="暂时收起登录提醒"
                onClick={() => setAuthBannerDismissed(true)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-fg-subtle hover:bg-surface-muted hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {uploadNotice ? (
          <div className="liquid-glass-banner flex items-center justify-between gap-2 rounded-2xl px-4 py-2 text-[12.5px] font-medium text-primary">
            <span className="min-w-0 truncate">{uploadNotice.text}</span>
            {uploadNotice.href ? (
              <Link
                href={uploadNotice.href}
                className="shrink-0 rounded-full bg-primary/12 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary hover:bg-primary/20"
              >
                {uploadNotice.linkLabel || "查看"}
              </Link>
            ) : null}
          </div>
        ) : null}

        {/* 2. 情境动态卡（1 个视觉锚点）：上课中用极光 Hero（支持右上角隐藏与随时展开），课余切换「今日学习脉搏」紧凑卡 */}
        {currentSlot ? (
          auroraCollapsed ? (
            <section aria-label="正在上课（已收起）" data-testid="home-aurora-collapsed-bar">
              <div className="hero-aurora relative flex items-center justify-between gap-2 overflow-hidden rounded-[18px] px-3.5 py-2.5 text-white">
                <button
                  type="button"
                  onClick={() => handleToggleAuroraCollapsed(false)}
                  className="relative z-10 flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-white" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 text-[11px] font-semibold text-white/85">
                        正在上课
                      </span>
                      <span className="truncate text-[13.5px] font-semibold text-white">
                        {currentSlot.courseName}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-white/75">
                      {currentSlot.location || "未设置教室"} · 第 {currentSlot.startPeriod}-{currentSlot.endPeriod} 节
                    </p>
                  </div>
                </button>
                <div className="relative z-10 flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={startingAutopilot}
                    onClick={() => void handleStartAutopilot(currentSlot.id)}
                    className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-white/95 px-2.5 text-[11.5px] font-semibold text-[#1B1230] shadow-xs transition hover:bg-white disabled:opacity-60"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>上课</span>
                  </button>
                  <button
                    type="button"
                    data-testid="home-aurora-expand-btn"
                    aria-label="展开正在上课沉浸视图"
                    onClick={() => handleToggleAuroraCollapsed(false)}
                    className="pressable inline-flex h-7 items-center gap-0.5 rounded-full bg-white/20 px-2.5 text-[11.5px] font-medium text-white backdrop-blur-md transition hover:bg-white/30"
                  >
                    <span>展开</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section aria-label="正在上课" data-testid="home-aurora-expanded-card">
              <div className="hero-aurora relative overflow-hidden rounded-[22px] p-4 text-white sm:p-5">
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md">
                      <span className="h-1.5 w-1.5 rounded-full bg-white" />
                      <span>正在上课</span>
                    </div>

                    <h3 className="mt-2.5 truncate text-[19px] font-semibold tracking-tight text-white sm:text-[21px]">
                      {currentSlot.courseName}
                    </h3>

                    <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-white/85">
                      <MapPin className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span className="truncate">
                        {currentSlot.location || "未设置教室"} · 第 {currentSlot.startPeriod}-{currentSlot.endPeriod} 节
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="home-aurora-hide-btn"
                    aria-label="隐藏正在上课沉浸视图"
                    onClick={() => handleToggleAuroraCollapsed(true)}
                    className="pressable inline-flex shrink-0 items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-white/30"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>隐藏</span>
                  </button>
                </div>

                <div className="relative z-10 mt-4 flex items-center">
                  <button
                    type="button"
                    disabled={startingAutopilot}
                    onClick={() => void handleStartAutopilot(currentSlot.id)}
                    className="pressable inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full bg-white/95 px-4 text-[13.5px] font-semibold text-[#1B1230] shadow-sm backdrop-blur-md transition hover:bg-white disabled:opacity-60"
                  >
                    {startingAutopilot ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>正在进入...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>开启沉浸上课</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>
          )
        ) : (
          <section
            aria-label="今日学习脉搏"
            data-testid="home-study-pulse"
            className="rounded-[22px] border border-primary/15 bg-gradient-to-br from-primary/10 via-surface to-surface p-3.5 shadow-[var(--sp-shadow-card)] dark:border-primary/28 dark:from-primary/18 dark:via-surface dark:to-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary dark:bg-primary/18">
                  <CalendarClock className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  {nextSlot ? (
                    <>
                      <p className="truncate text-[13px] font-semibold text-fg">
                        下节 · {nextSlot.courseName}
                      </p>
                      <p className="truncate text-[11.5px] text-fg-muted">
                        {minutesToNext != null ? formatMinutesCountdown(minutesToNext) : `第 ${nextSlot.startPeriod}-${nextSlot.endPeriod} 节`}
                        {nextSlot.location ? ` · ${nextSlot.location}` : ""}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="truncate text-[13px] font-semibold text-fg">
                        {todaySlotCount > 0 ? "今日课程已结束" : "今日学习脉搏"}
                      </p>
                      <p className="truncate text-[11.5px] text-fg-muted">
                        {todaySlotCount > 0
                          ? "适合巩固闪卡、完成作业与整理课堂笔记"
                          : "随时记录课堂、刷卡复盘或打开工具中心"}
                      </p>
                    </>
                  )}
                </div>
              </div>
              <Link
                href="/timetable"
                data-testid="home-timetable-link"
                className="pressable inline-flex shrink-0 items-center gap-0.5 rounded-full bg-surface-muted/90 px-2.5 py-1 text-[11.5px] font-medium text-fg-muted hover:text-primary dark:bg-white/10 dark:text-fg"
              >
                <span>课表</span>
                <ChevronRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="home-pulse-review"
                onClick={() => navigateTo("/review")}
                className="pressable flex items-center justify-between rounded-2xl bg-surface/95 px-3 py-2 text-left ring-1 ring-stroke/60 transition hover:ring-violet-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[11.5px] font-medium text-fg-muted">待复习</span>
                <span className="text-[15px] font-semibold tabular-nums text-violet-600 dark:text-violet-400">
                  {handoff?.dueFlashcardCount ?? 0}
                </span>
              </button>

              <button
                type="button"
                data-testid="home-pulse-homework"
                onClick={() => navigateTo("/homework")}
                className="pressable flex items-center justify-between rounded-2xl bg-surface/95 px-3 py-2 text-left ring-1 ring-stroke/60 transition hover:ring-emerald-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[11.5px] font-medium text-fg-muted">待交作业</span>
                <span className="text-[15px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {handoff?.openHomeworkCount ?? 0}
                </span>
              </button>

              <button
                type="button"
                data-testid="home-pulse-pending"
                onClick={() => {
                  if (reviewSessionId && totalNeedsReviewCount > 0) {
                    setReviewSessionTarget(reviewSessionId);
                    setReviewDrawerOpen(true);
                  } else {
                    navigateTo("/notes");
                  }
                }}
                className="pressable flex items-center justify-between rounded-2xl bg-surface/95 px-3 py-2 text-left ring-1 ring-stroke/60 transition hover:ring-amber-400/50 dark:bg-surface-muted/85 dark:ring-white/10"
              >
                <span className="text-[11.5px] font-medium text-fg-muted">待核对</span>
                <span className="text-[15px] font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  {totalNeedsReviewCount}
                </span>
              </button>
            </div>
          </section>
        )}

        {/* 2.5 每周学习周报卡片（周一自动生成或用户手动推送到首页时展示，可一键关闭） */}
        {weeklyDigest?.showOnHome ? (
          <section
            aria-label="每周学习周报"
            data-testid="home-weekly-digest-card"
            className="flex items-center gap-2.5 rounded-[18px] border border-indigo-500/20 bg-gradient-to-r from-indigo-500/8 via-surface to-surface px-3.5 py-2.5 shadow-[var(--sp-shadow-card)] dark:border-indigo-400/25 dark:from-indigo-500/18 dark:via-surface dark:to-surface"
          >
            <Link
              href="/weekly"
              data-testid="home-weekly-digest-link"
              className="flex min-w-0 flex-1 items-center gap-2.5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/18 dark:text-indigo-300">
                <CalendarRange className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-semibold text-fg">
                    上周学习周报
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] text-fg-muted">
                    {weeklyDigest.dateRangeLabel}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-fg-muted">
                  录课 {weeklyDigest.recordingMinutes} 分钟 · 复习 {weeklyDigest.reviewCompletionRate}% · 攻克{" "}
                  {weeklyDigest.weaknessChanges.masteredCount} 个薄弱点
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-indigo-500/12 px-2.5 py-1 text-[11px] font-semibold text-indigo-600 dark:bg-indigo-400/20 dark:text-indigo-200">
                分享图
              </span>
            </Link>
            <button
              type="button"
              data-testid="home-weekly-dismiss"
              aria-label="隐藏本周周报提示"
              onClick={() => {
                const targetId = weeklyDigest.id;
                setWeeklyDigest((prev) => (prev ? { ...prev, showOnHome: false } : null));
                void updateWeeklyReportHome(targetId, { dismissedOnHome: true }).catch(() => null);
              }}
              className="pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-subtle hover:bg-surface-muted hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </section>
        ) : null}

        {/* 3. 2 大高频主采集卡 + 单排 5 格自定义快捷栏（第 5 格固定「更多」→ /tools） */}
        <section aria-label="快捷入口" className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="home-capture-card"
              onClick={() => navigateTo("/capture")}
              className="pressable flex items-center gap-3 rounded-[20px] bg-surface p-3.5 text-left shadow-[var(--sp-shadow-card)] transition-transform active:scale-[0.98] sm:p-4"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-rose-500/12 text-rose-600 dark:text-rose-400 sm:h-11 sm:w-11">
                <AudioLines className="h-5 w-5" strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-fg sm:text-[15px]">课堂录音</p>
                <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">
                  分人转写·板书
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => navigateTo("/meetings")}
              className="pressable flex items-center gap-3 rounded-[20px] bg-surface p-3.5 text-left shadow-[var(--sp-shadow-card)] transition-transform active:scale-[0.98] sm:p-4"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-sky-500/12 text-sky-600 dark:text-sky-400 sm:h-11 sm:w-11">
                <Mic className="h-5 w-5" strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-fg sm:text-[15px]">会议纪要</p>
                <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">
                  分人录音·协作
                </p>
              </div>
            </button>
          </div>

          <div
            data-testid="home-tools-grid"
            className="grid grid-cols-5 gap-1 rounded-[20px] bg-surface px-1.5 py-2 shadow-[var(--sp-shadow-card)] sm:px-2 sm:py-2.5"
          >
            {pinnedTools.map((tool) => {
              const badgeCount = getToolBadge(tool);
              return (
                <button
                  key={tool.id}
                  type="button"
                  data-testid={`home-tool-${tool.id}`}
                  onClick={() => handleToolClick(tool)}
                  className="group pressable relative flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-[14px] px-0.5 py-1.5 text-center transition hover:bg-surface-muted/60 active:scale-[0.97]"
                >
                  <span
                    className={cn(
                      "relative flex h-9 w-9 items-center justify-center rounded-[12px] sm:h-10 sm:w-10",
                      tool.iconClass,
                    )}
                  >
                    <ToolIcon iconKey={tool.iconKey} className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                    {badgeCount > 0 ? (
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
                  <span className="w-full truncate text-[11px] font-medium leading-tight text-fg sm:text-[12px]">
                    {tool.homeLabel}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              data-testid="home-tool-more"
              onClick={() => navigateTo("/tools")}
              className="group pressable flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-[14px] px-0.5 py-1.5 text-center transition hover:bg-surface-muted/60 active:scale-[0.97]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-surface-muted text-fg-muted transition group-hover:text-primary sm:h-10 sm:w-10">
                <LayoutGrid className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.9} />
              </span>
              <span className="w-full truncate text-[11px] font-medium leading-tight text-fg sm:text-[12px]">
                更多
              </span>
            </button>
          </div>
        </section>

        {/* 4. 最近记录：标题行只保留 1 个「全部笔记」入口，主体流自然填满下半屏 */}
        <section aria-label="最近记录" className="space-y-2.5 pt-0.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="heading-section">最近记录</h3>
            <Link
              href="/notes"
              className="text-[12.5px] font-medium text-primary hover:underline"
            >
              全部笔记
            </Link>
          </div>

          {realCourses.length > 0 ? (
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <ScrollFadeStrip
                  testId="home-course-pills"
                  disabled={coursesExpanded}
                  fadeRightPx={realCourses.length > 3 ? 28 : 20}
                  innerClassName="gap-1.5 pb-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setActiveCourseId("all")}
                    className={cn(
                      "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                      activeCourseId === "all"
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    全部
                  </button>
                  {realCourses.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCourseId(c.id)}
                      className={cn(
                        "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                        activeCourseId === c.id
                          ? "liquid-glass-primary"
                          : "liquid-glass-btn text-fg-muted hover:text-fg",
                      )}
                    >
                      {c.name}
                    </button>
                  ))}
                  {coursesExpanded && realCourses.length > 3 ? (
                    <button
                      type="button"
                      data-testid="home-courses-expand-toggle"
                      onClick={() => setCoursesExpanded(false)}
                      className="pressable shrink-0 rounded-full bg-surface-muted px-3 py-1.5 text-[11.5px] font-medium text-fg-muted hover:text-primary"
                    >
                      收起
                    </button>
                  ) : null}
                </ScrollFadeStrip>
              </div>
              {!coursesExpanded && realCourses.length > 3 ? (
                <button
                  type="button"
                  data-testid="home-courses-expand-toggle"
                  aria-label="展开全部课程分类"
                  onClick={() => setCoursesExpanded(true)}
                  className="pressable inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-surface/95 px-2.5 text-[11.5px] font-medium text-fg-muted shadow-sm ring-1 ring-stroke/70 transition hover:text-primary dark:bg-surface-muted/90 dark:ring-white/12"
                >
                  <span>展开</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}

          {!sessionsLoaded ? (
            <SessionListSkeleton count={3} />
          ) : filteredSessions.length === 0 ? (
            <div
              data-testid="home-empty-sessions"
              className="liquid-glass-card rounded-2xl px-6 py-7 text-center"
            >
              <p className="text-[13.5px] font-medium text-fg">暂无学习记录</p>
              <p className="mt-1 text-[12px] text-fg-subtle">
                点击「课堂录音」或进入「更多」使用随手速记开始第一条记录
              </p>
            </div>
          ) : (
            <div className="liquid-glass-card divide-y divide-stroke/35 overflow-hidden rounded-2xl">
              {filteredSessions.map((s) => {
                const targetUrl =
                  s.sessionMode === "meeting"
                    ? `/meetings?id=${encodeURIComponent(s.id)}`
                    : buildSessionLink(s.id);
                return (
                  <SwipeableSessionRow
                    key={s.id}
                    session={s}
                    isSwipedOpen={swipedSessionId === s.id}
                    onSwipeOpenChange={(open) => setSwipedSessionId(open ? s.id : null)}
                    onOpen={() => navigateTo(targetUrl)}
                    onOpenReview={() => {
                      setReviewSessionTarget(s.id);
                      setReviewDrawerOpen(true);
                    }}
                    onRequestDelete={() => setDeleteSessionTarget(s)}
                    onLongPressMenu={() => setActionSheetSession(s)}
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>

      <Dialog
        open={quickNoteOpen}
        onClose={() => setQuickNoteOpen(false)}
        title="随手速记"
        description="快速记录灵感、定理或课堂关键句，自动归档至课程笔记"
        placement="bottom"
        testId="home-quick-note-dialog"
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
              {savingQuickNote ? "保存中…" : "保存笔记"}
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
                list="home-quick-note-courses"
                className="input-base mt-1"
              />
              <datalist id="home-quick-note-courses">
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

      <ReviewQueueDrawer
        open={reviewDrawerOpen}
        onClose={() => setReviewDrawerOpen(false)}
        sessionId={reviewSessionId}
        onUpdated={() => {
          fetchDeviceHandoff().then(setHandoff).catch(() => null);
          typedCall<SessionSummary[]>("/sessions")
            .then((res) => setSessions(Array.isArray(res) ? res : []))
            .catch(() => null);
        }}
      />

      <Dialog
        open={actionSheetSession !== null}
        onClose={() => setActionSheetSession(null)}
        title={actionSheetSession?.title || "记录操作"}
        description={
          actionSheetSession
            ? `${actionSheetSession.courseName} · ${actionSheetSession.noteBlockCount} 条笔记（也可在列表项上左滑快速删除）`
            : undefined
        }
        placement="bottom"
        testId="home-session-action-sheet"
      >
        {actionSheetSession ? (
          <div className="space-y-2 pb-1">
            <button
              type="button"
              onClick={() => {
                const s = actionSheetSession;
                setActionSheetSession(null);
                navigateTo(
                  s.sessionMode === "meeting"
                    ? `/meetings?id=${encodeURIComponent(s.id)}`
                    : buildSessionLink(s.id),
                );
              }}
              className="flex min-h-[44px] w-full items-center justify-between rounded-2xl bg-surface-muted/70 px-4 text-[14px] font-medium text-fg transition hover:bg-surface-muted"
            >
              <span>打开查看详情</span>
              <ChevronRight className="h-4 w-4 text-fg-subtle" />
            </button>
            <button
              type="button"
              data-testid="home-session-sheet-delete"
              onClick={() => {
                const s = actionSheetSession;
                setActionSheetSession(null);
                setDeleteSessionTarget(s);
              }}
              className="flex min-h-[44px] w-full items-center justify-between rounded-2xl bg-danger-soft px-4 text-[14px] font-medium text-danger transition hover:brightness-95"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                删除此记录
              </span>
            </button>
          </div>
        ) : null}
      </Dialog>

      <DeleteConfirmDialog
        open={deleteSessionTarget !== null}
        onClose={() => setDeleteSessionTarget(null)}
        importance={
          deleteSessionTarget &&
          (deleteSessionTarget.audioSegmentCount > 0 || deleteSessionTarget.noteBlockCount > 0)
            ? "high"
            : "medium"
        }
        title={
          deleteSessionTarget
            ? `删除${deleteSessionTarget.sessionMode === "meeting" ? "会议" : "课堂"}「${deleteSessionTarget.title}」？`
            : "删除记录？"
        }
        description={
          deleteSessionTarget
            ? `当前记录包含 ${deleteSessionTarget.audioSegmentCount} 段录音、${deleteSessionTarget.noteBlockCount} 条笔记与关联检索索引。`
            : undefined
        }
        onConfirm={async () => {
          if (!deleteSessionTarget) return;
          await typedCall(`/sessions/${encodeURIComponent(deleteSessionTarget.id)}`, {
            method: "DELETE",
          });
          setSessions((prev) => prev.filter((item) => item.id !== deleteSessionTarget.id));
          fetchDeviceHandoff().then(setHandoff).catch(() => null);
        }}
      />
      <OnboardingSpotlightTour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        initialStep={tourInitialStep}
        progress={onboardingProgress}
      />
    </AppShell>
  );
}
