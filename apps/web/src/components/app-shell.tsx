"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ArrowLeft,
  AudioLines,
  BarChart3,
  BookMarked,
  BookOpen,
  BookmarkCheck,
  Bot,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  FileText,
  Flame,
  FolderKanban,
  Home,
  Info,
  LayoutGrid,
  Mic,
  Network,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";

import { SkipLink } from "./skip-link";
import { SystemStatus } from "./system-status";
import { ThemeToggle } from "./theme-toggle";
import { useAppNav } from "./NavigationStackProvider";

const CommandPalette = dynamic(
  () => import("./command-palette").then((mod) => mod.CommandPalette),
  { ssr: false },
);
const FloatingRecorderBar = dynamic(
  () => import("./floating-recorder-bar").then((mod) => mod.FloatingRecorderBar),
  { ssr: false },
);
const FloatingFocusBar = dynamic(
  () => import("./floating-focus-bar").then((mod) => mod.FloatingFocusBar),
  { ssr: false },
);
import { useAgentRuntime } from "@/lib/agent-runtime";
import { ROOT_BACK_EVENT } from "@/lib/back-navigation";
import { exitNativeApp } from "@/lib/app-lifecycle";
import { isNative } from "@/lib/device";
import { useKeyboardOpen, useVisualViewportHeight } from "@/lib/use-visual-viewport";
import { cn } from "@/lib/utils";

const primaryNav = [
  { href: "/", label: "首页", short: "首页", icon: Home, key: "home" },
  { href: "/timetable", label: "课表", short: "课表", icon: CalendarDays, key: "timetable" },
  { href: "/agent", label: "AI 助教", short: "AI 助教", icon: Bot, key: "agent" },
  { href: "/settings", label: "我的", short: "我的", icon: Settings, key: "settings" },
];

const secondaryNav = [
  { href: "/search", label: "全局搜索", icon: Search, key: "search" },
  { href: "/capture", label: "课堂录音", icon: AudioLines, key: "capture" },
  { href: "/meetings", label: "会议纪要", icon: Mic, key: "meetings" },
  { href: "/notes", label: "全部笔记", icon: BookOpen, key: "notes" },
  { href: "/courseware", label: "课件仓库", icon: FolderKanban, key: "courseware" },
  { href: "/topics", label: "跨课专题", icon: BookmarkCheck, key: "topics" },
  { href: "/review", label: "复习与闪卡", icon: Sparkles, key: "review" },
  { href: "/homework", label: "随堂作业", icon: CheckSquare, key: "homework" },
  { href: "/sprint", label: "期末冲刺", icon: Flame, key: "sprint" },
  { href: "/reports/compose", label: "AI 报告写作", icon: FileText, key: "reports" },
  { href: "/analytics", label: "学情统计", icon: BarChart3, key: "analytics" },
  { href: "/weekly", label: "学习周报", icon: CalendarRange, key: "weekly" },
  { href: "/workspace", label: "知识图谱", icon: Network, key: "workspace" },
  { href: "/terms", label: "专业词库", icon: BookMarked, key: "terms" },
  { href: "/archive", label: "归档库", icon: Archive, key: "archive" },
  { href: "/tools", label: "工具中心", icon: LayoutGrid, key: "tools" },
  { href: "/about", label: "关于", icon: Info, key: "about" },
];

interface AppShellProps {
  children: React.ReactNode;
  active: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  mobileBack?: { href: string; label: string };
  hideMobileNav?: boolean;
  hideHeader?: boolean;
  hideDesktopHeader?: boolean;
  fullBleed?: boolean;
  lockViewport?: boolean;
}

/** UI 组件：渲染app页面外壳界面与交互。 */
export function AppShell({
  children,
  active,
  title,
  subtitle,
  actions,
  mobileBack,
  hideMobileNav = false,
  hideHeader = false,
  hideDesktopHeader = false,
  fullBleed = false,
  lockViewport = false,
}: AppShellProps) {
  useVisualViewportHeight();
  const keyboardOpen = useKeyboardOpen();
  const { goBack, previousLabel } = useAppNav();
  const { streamingSessionIds } = useAgentRuntime();
  const hasBackgroundAgentTask = streamingSessionIds.length > 0 && active !== "agent";
  const [scrolled, setScrolled] = useState(false);

  const isTopLevelTab =
    active === "home" ||
    active === "timetable" ||
    active === "agent" ||
    active === "settings";
  const effectiveBack = mobileBack ?? (!isTopLevelTab ? { href: "/", label: "首页" } : undefined);
  const backButtonLabel = effectiveBack ? previousLabel ?? effectiveBack.label : "";
  const showBottomNav = isTopLevelTab && !hideMobileNav && !effectiveBack && !keyboardOpen;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const handleUnifiedBack = useCallback(() => {
    const ev = new CustomEvent("scholarpulse:before-back", { cancelable: true });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) {
      return true;
    }
    if (effectiveBack) {
      goBack(effectiveBack.href);
      return true;
    }
    if (active !== "home") {
      goBack("/");
      return true;
    }
    if (isNative()) void exitNativeApp();
    return true;
  }, [active, effectiveBack, goBack]);

  useEffect(() => {
    const onRootBack = () => {
      handleUnifiedBack();
    };
    window.addEventListener(ROOT_BACK_EVENT, onRootBack);
    return () => window.removeEventListener(ROOT_BACK_EVENT, onRootBack);
  }, [handleUnifiedBack]);

  return (
    <div
      id="app-root"
      data-app-root
      className={cn(
        "w-full min-w-0 max-w-full overflow-x-clip pt-[env(safe-area-inset-top,0px)]",
        lockViewport
          ? "flex h-[var(--sp-vvh,100dvh)] flex-col overflow-hidden"
          : "min-h-[100dvh]",
        showBottomNav
          ? lockViewport
            ? "pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0"
            : "pb-[calc(6.25rem+env(safe-area-inset-bottom))] lg:pb-0"
          : lockViewport
            ? "pb-0"
            : "pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:pb-0",
        "lg:pl-[236px]",
      )}
    >
      {/* 手机端顶部状态栏安全区无缝浅色/暗色底衬（避免内容顶进系统状态栏且杜绝黑边） */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[env(safe-area-inset-top,0px)] bg-canvas/90 backdrop-blur-md lg:hidden"
      />
      <SkipLink />

      {/* 桌面端左侧液态玻璃导航栏 */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[236px] flex-col border-r border-stroke/55 bg-surface/75 px-3.5 py-5 backdrop-blur-2xl lg:flex">
        <Link href="/" className="flex min-h-[42px] items-center gap-2.5 rounded-xl px-2 transition hover:bg-surface-muted/50">
          <span className="liquid-glass-primary flex h-8 w-8 items-center justify-center rounded-xl">
            <BookmarkCheck className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 leading-tight">
            <span className="block truncate text-[15px] font-semibold tracking-tight text-fg">
              智脉笔记
            </span>
            <span className="block truncate text-[10.5px] font-medium text-fg-subtle">
              ScholarPulse
            </span>
          </div>
        </Link>

        <nav aria-label="主导航" className="mt-5 flex flex-col gap-1">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <Link
                key={item.key}
                href={item.href}
                data-nav-item={item.key}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "pressable flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-[13.5px] font-medium transition-all duration-150",
                  isActive
                    ? "liquid-glass-primary"
                    : "text-fg-muted hover:bg-surface-muted/75 hover:text-fg",
                )}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={isActive ? 2.2 : 1.85} aria-hidden />
                <span>{item.label}</span>
                {item.key === "agent" && hasBackgroundAgentTask ? (
                  <span
                    className={cn(
                      "ml-auto inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                      isActive ? "bg-white/20 text-white" : "bg-primary/12 text-primary",
                    )}
                    title="AI 助教正在后台回答"
                  >
                    <span className={cn("h-1.5 w-1.5 animate-pulse rounded-full", isActive ? "bg-white" : "bg-primary")} />
                    回答中
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-stroke/55 pt-3.5">
          <p className="px-3 text-[11px] font-medium tracking-wide text-fg-subtle">
            学习工作台
          </p>
          <nav aria-label="二级导航" className="no-scrollbar mt-2 flex flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5">
            {secondaryNav.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.key || (item.key === "review" && active === "flashcards");
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={cn(
                    "flex min-h-[34px] shrink-0 items-center gap-2.5 rounded-xl px-3 text-[12.5px] transition-colors duration-150",
                    isActive
                      ? "bg-primary/10 font-medium text-primary"
                      : "text-fg-muted hover:bg-surface-muted/65 hover:text-fg",
                  )}
                >
                  <Icon className="h-[15px] w-[15px] shrink-0" strokeWidth={isActive ? 2.1 : 1.8} aria-hidden />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="mt-3 shrink-0 space-y-2.5 border-t border-stroke/45 pt-3.5">
          <ThemeToggle />
          <SystemStatus />
        </div>
      </aside>

      {/* 吸顶顶栏隐藏时仍保持全局 Ctrl/⌘+K 快捷键生效 */}
      {hideDesktopHeader ? <CommandPalette hideTrigger /> : null}

      {/* 吸顶顶栏：移动端保留居中标题与返回；桌面端左对齐标题并免去重复导航 */}
      <header
        className={cn(
          "sticky top-0 z-30 transition-all duration-200",
          scrolled ? "liquid-glass border-b border-transparent" : "bg-transparent",
          hideHeader && hideDesktopHeader
            ? "hidden"
            : hideHeader
              ? "hidden lg:block"
              : hideDesktopHeader
                ? "lg:hidden"
                : null,
          (active === "home" || active === "settings") && !mobileBack && "hidden lg:block",
        )}
      >
        <div className="container-page grid h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 lg:flex lg:h-14 lg:items-center lg:justify-between lg:gap-4">
          <div className="flex min-w-0 items-center gap-1.5 lg:hidden">
            {effectiveBack ? (
              <button
                type="button"
                onClick={handleUnifiedBack}
                data-testid="mobile-back"
                className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                <span className="max-w-[5rem] truncate">{backButtonLabel}</span>
              </button>
            ) : null}
          </div>

          <div className="flex min-w-0 items-center justify-center gap-2.5 lg:justify-start">
            {effectiveBack && (effectiveBack.href !== "/" || previousLabel) ? (
              <button
                type="button"
                onClick={handleUnifiedBack}
                className="pressable hidden min-h-[34px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary transition hover:bg-primary/8 lg:inline-flex"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                <span>{backButtonLabel}</span>
              </button>
            ) : null}
            <h1
              className={cn(
                "min-w-0 max-w-[58vw] truncate text-center text-[16px] font-semibold tracking-tight text-fg transition-opacity duration-200 lg:max-w-[28rem] lg:text-left lg:text-[17px]",
                (active === "home" || active === "settings") && !mobileBack && !scrolled && "opacity-0 lg:opacity-100",
              )}
            >
              {title}
            </h1>
          </div>

          <div className="flex items-center justify-end gap-2">
            <div className="hidden items-center gap-2 lg:flex">
              <CommandPalette />
            </div>
          </div>
        </div>
      </header>

      <div
        className={cn(
          "min-w-0",
          fullBleed ? "w-full px-0" : "container-page",
          lockViewport && "flex min-h-0 flex-1 flex-col overflow-hidden",
          fullBleed
            ? "pt-0"
            : lockViewport
              ? "pt-0 lg:pt-1"
              : hideHeader || ((active === "home" || active === "settings") && !mobileBack)
                ? "pt-1.5 lg:pt-4"
                : "pt-2 lg:pt-3",
        )}
      >
        {/* 注意：全局 ConfigBanner 已移除，改为在具体 AI 功能触发时按需页面内提醒 */}
        {!hideHeader && (subtitle || actions) ? (
          <div className="flex min-w-0 flex-col gap-2.5 pb-3.5 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
            {subtitle ? (
              <p className="caption min-w-0 flex-1 leading-relaxed sm:truncate" title={subtitle}>
                {subtitle}
              </p>
            ) : (
              <span className="hidden sm:block" />
            )}
            {actions ? <div className="shrink-0">{actions}</div> : null}
          </div>
        ) : null}
        <main
          id="main-content"
          tabIndex={-1}
          data-testid="main-content"
          className={cn("min-w-0 outline-none", lockViewport && "flex min-h-0 flex-1 flex-col overflow-hidden")}
        >
          {children}
        </main>
      </div>

      {!keyboardOpen && <FloatingRecorderBar />}
      {!keyboardOpen && <FloatingFocusBar />}

      {/* 移动端悬浮液态玻璃胶囊底部 Dock */}
      {showBottomNav ? (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 lg:hidden"
          style={{
            paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))",
          }}
        >
          <nav
            aria-label="移动主导航"
            data-testid="mobile-nav"
            className="liquid-glass-pill pointer-events-auto mx-auto grid w-full max-w-[380px] grid-cols-4 items-center gap-1 rounded-full p-1.5"
          >
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  data-nav-item-mobile={item.key}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "pressable relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1.5 text-[10.5px] transition-all duration-200",
                    isActive
                      ? "font-semibold text-primary"
                      : "font-medium text-fg-subtle hover:text-fg",
                  )}
                  style={
                    isActive
                      ? { backgroundColor: "var(--sp-glass-active-pill)" }
                      : undefined
                  }
                >
                  <span className="relative flex items-center justify-center">
                    <Icon
                      className="h-[19px] w-[19px] transition-transform duration-200"
                      strokeWidth={isActive ? 2.3 : 1.75}
                      aria-hidden
                    />
                    {item.key === "agent" && hasBackgroundAgentTask ? (
                      <span
                        aria-label="AI 助教后台生成中"
                        className="absolute -right-1.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-primary ring-2 ring-surface"
                      />
                    ) : null}
                  </span>
                  <span className="leading-none">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      ) : null}
    </div>
  );
}
