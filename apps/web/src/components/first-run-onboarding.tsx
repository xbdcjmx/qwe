"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  AudioLines,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MousePointerClick,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { hapticSuccess, hapticTap } from "@/lib/haptics";
import { readOnboardingTourSeen, writeOnboardingTourSeen } from "@/lib/onboarding-state";
import { buildSessionLink } from "@/lib/session-link";
import { cn } from "@/lib/utils";
import { useTheme } from "@/providers/theme-provider";

export { readOnboardingTourSeen, writeOnboardingTourSeen };

export interface OnboardingProgress {
  hasTimetable: boolean;
  hasSession: boolean;
  hasAiNotes: boolean;
  firstSessionId?: string | null;
}

interface SpotlightStepSpec {
  id: "timetable" | "capture" | "ai" | "search";
  shortTitle: string;
  badgeLabel: string;
  title: string;
  subtitle: string;
  targetSelectors: string[];
  holePaddingX: number;
  holePaddingY: number;
  holeRadius: number;
  image?: string;
  tags: string[];
  ctaLabel?: string;
  accentRingLight: string;
  accentRingDark: string;
  accentGlowLight: string;
  accentGlowDark: string;
  accentPillLight: string;
  accentPillDark: string;
  icon: typeof CalendarDays;
}

const SPOTLIGHT_STEPS: SpotlightStepSpec[] = [
  {
    id: "timetable",
    shortTitle: "导入课表",
    badgeLabel: "第 1 步 · 排课提醒",
    title: "一键导入本学期课表",
    subtitle: "支持教务系统本地零存密导入、拍照识别或 ICS 文件；导入后自动开启课前提醒与一键沉浸上课。",
    targetSelectors: [
      '[data-testid="home-timetable-link"]',
      '[data-nav-item-mobile="timetable"]',
      '[data-nav-item="timetable"]',
    ],
    holePaddingX: 8,
    holePaddingY: 6,
    holeRadius: 999,
    image: "/onboarding/step-1-timetable.png",
    tags: ["本地零存密", "课前 15 分钟提醒"],
    ctaLabel: "去导入课表",
    accentRingLight: "rgba(37, 99, 235, 0.95)",
    accentRingDark: "rgba(96, 165, 250, 0.98)",
    accentGlowLight: "rgba(37, 99, 235, 0.36)",
    accentGlowDark: "rgba(59, 130, 246, 0.5)",
    accentPillLight: "bg-blue-50 text-blue-700 ring-1 ring-blue-200/80",
    accentPillDark: "bg-blue-500/20 text-blue-200 ring-1 ring-blue-400/35",
    icon: CalendarDays,
  },
  {
    id: "capture",
    shortTitle: "录第一节课",
    badgeLabel: "第 2 步 · 课堂采集",
    title: "录下你的第一节课",
    subtitle: "实时分人转写与熄屏后台保活；听不懂随时一键打「疑问点」，顺手拍板书自动四角拉平去反光。",
    targetSelectors: ['[data-testid="home-capture-card"]'],
    holePaddingX: 6,
    holePaddingY: 6,
    holeRadius: 24,
    image: "/onboarding/step-2-capture.png",
    tags: ["熄屏保活录音", "拍板书去反光"],
    ctaLabel: "开始录课",
    accentRingLight: "rgba(225, 29, 72, 0.92)",
    accentRingDark: "rgba(251, 113, 133, 0.96)",
    accentGlowLight: "rgba(244, 63, 94, 0.32)",
    accentGlowDark: "rgba(244, 63, 94, 0.45)",
    accentPillLight: "bg-rose-50 text-rose-700 ring-1 ring-rose-200/80",
    accentPillDark: "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/35",
    icon: AudioLines,
  },
  {
    id: "ai",
    shortTitle: "AI 整理助教",
    badgeLabel: "第 3 步 · 证据链整理",
    title: "体验 AI 证据链整理与助教",
    subtitle: "自动整理带数学公式与原声时间戳的笔记、推导证明树和智能间隔复习闪卡，支持导出 Anki 与 Obsidian。",
    targetSelectors: ['[data-nav-item-mobile="agent"]', '[data-nav-item="agent"]'],
    holePaddingX: 8,
    holePaddingY: 6,
    holeRadius: 999,
    image: "/onboarding/step-3-ai-organize.png",
    tags: ["原声/板书溯源", "自动生成闪卡"],
    ctaLabel: "体验 AI 助教",
    accentRingLight: "rgba(124, 58, 237, 0.95)",
    accentRingDark: "rgba(167, 139, 250, 0.98)",
    accentGlowLight: "rgba(139, 92, 246, 0.34)",
    accentGlowDark: "rgba(139, 92, 246, 0.5)",
    accentPillLight: "bg-violet-50 text-violet-700 ring-1 ring-violet-200/80",
    accentPillDark: "bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/35",
    icon: Sparkles,
  },
  {
    id: "search",
    shortTitle: "全局搜索",
    badgeLabel: "第 4 步 · 极速检索",
    title: "一框搜遍全部学习资料",
    subtitle: "点这里（或在首页轻轻下拉）即可同时搜笔记、课件页码、录音逐字稿、闪卡与术语，也可在「我的 → 新手引导」随时重温。",
    targetSelectors: ['[data-testid="home-search-toggle"]', '[data-testid="home-tool-more"]'],
    holePaddingX: 8,
    holePaddingY: 6,
    holeRadius: 999,
    tags: ["笔记", "课件全文", "逐字稿", "闪卡", "术语"],
    accentRingLight: "rgba(2, 132, 199, 0.95)",
    accentRingDark: "rgba(56, 189, 248, 0.98)",
    accentGlowLight: "rgba(14, 165, 233, 0.34)",
    accentGlowDark: "rgba(14, 165, 233, 0.48)",
    accentPillLight: "bg-sky-50 text-sky-700 ring-1 ring-sky-200/80",
    accentPillDark: "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35",
    icon: Search,
  },
];

interface SpotlightHoleRect {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  vw: number;
  vh: number;
}

/** 解析定位targetelement。 */
function resolveTargetElement(selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 4 && rect.height > 4) {
      return el;
    }
  }
  return null;
}

/** 解析定位stephref。 */
function resolveStepHref(step: SpotlightStepSpec, progress?: OnboardingProgress): string | null {
  if (step.id === "timetable") return "/timetable";
  if (step.id === "capture") return "/capture";
  if (step.id === "ai") {
    return progress?.firstSessionId ? buildSessionLink(progress.firstSessionId) : "/agent";
  }
  return null;
}

/** 边界限幅clamp。 */
function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/** React Hook：管理effective暗黑模式mode状态与副作用。 */
function useEffectiveDarkMode(): boolean {
  const { resolvedTheme } = useTheme();
  const [domDark, setDomDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return resolvedTheme === "dark";
    return document.documentElement.classList.contains("dark");
  });

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setDomDark(document.documentElement.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, [resolvedTheme]);

  return domDark;
}

/**
 * 全屏聚光灯新手漫游引导（跟随系统浅/深色主题）：
 * - 首次打开自动全屏弹出，周围背景压暗、真实目标入口高亮；
 * - 白天（浅色）模式使用清爽纯白面板与白色跳过胶囊，暗黑模式使用深空暗黑面板；
 * - 附带呼吸脉冲光环 + 弹跳点击动效提示 + 指示箭头，全程可顶部一键「跳过引导」。
 */
export function OnboardingSpotlightTour({
  open,
  onClose,
  initialStep = 0,
  progress,
}: {
  open: boolean;
  onClose: () => void;
  initialStep?: number;
  progress?: OnboardingProgress;
}) {
  const router = useRouter();
  const isDark = useEffectiveDarkMode();
  const [mounted, setMounted] = useState(false);
  const [stepIdx, setStepIdx] = useState(initialStep);
  const [wasOpen, setWasOpen] = useState(open);
  const [hole, setHole] = useState<SpotlightHoleRect | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStepIdx(clamp(initialStep, 0, SPOTLIGHT_STEPS.length - 1));
    }
  }

  const step = SPOTLIGHT_STEPS[stepIdx] ?? SPOTLIGHT_STEPS[0];
  const StepIcon = step.icon;
  const ctaHref = resolveStepHref(step, progress);

  const accentRing = isDark ? step.accentRingDark : step.accentRingLight;
  const accentGlow = isDark ? step.accentGlowDark : step.accentGlowLight;
  const accentPill = isDark ? step.accentPillDark : step.accentPillLight;
  const backdropColor = isDark ? "rgba(2, 6, 23, 0.84)" : "rgba(15, 23, 42, 0.62)";
  const panelBg = isDark ? "rgb(15, 23, 42)" : "rgb(255, 255, 255)";
  const caretBg = isDark ? "rgb(15, 23, 42)" : "rgb(255, 255, 255)";
  const skipBg = isDark ? "rgba(15, 23, 42, 0.92)" : "rgb(255, 255, 255)";

  const measureTarget = useCallback(
    (allowScroll: boolean) => {
      if (typeof window === "undefined") return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const el = resolveTargetElement(step.targetSelectors);
      if (!el) {
        setHole(null);
        return;
      }

      const initialRect = el.getBoundingClientRect();
      if (allowScroll && (initialRect.top < 12 || initialRect.bottom > vh - 12)) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      const rect = el.getBoundingClientRect();
      const x = clamp(Math.round(rect.left - step.holePaddingX), 4, vw - 12);
      const y = clamp(Math.round(rect.top - step.holePaddingY), 4, vh - 12);
      const w = clamp(Math.round(rect.width + step.holePaddingX * 2), 24, vw - x - 4);
      const h = clamp(Math.round(rect.height + step.holePaddingY * 2), 24, vh - y - 4);
      const r = Math.min(step.holeRadius, Math.round(Math.min(w, h) / 2));

      setHole({ x, y, w, h, r, vw, vh });
    },
    [step],
  );

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    measureTarget(true);

    const settleTimer = window.setTimeout(() => measureTarget(false), 180);
    const lateTimer = window.setTimeout(() => measureTarget(false), 380);
    const onResizeOrScroll = () => measureTarget(false);

    window.addEventListener("resize", onResizeOrScroll, { passive: true });
    window.addEventListener("scroll", onResizeOrScroll, { passive: true });
    window.visualViewport?.addEventListener("resize", onResizeOrScroll);

    return () => {
      window.clearTimeout(settleTimer);
      window.clearTimeout(lateTimer);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll);
      window.visualViewport?.removeEventListener("resize", onResizeOrScroll);
    };
  }, [open, mounted, measureTarget]);

  const handleDismiss = useCallback(
    (completed: boolean) => {
      writeOnboardingTourSeen(true);
      if (completed) {
        hapticSuccess();
      } else {
        hapticTap();
      }
      onClose();
    },
    [onClose],
  );

  const handleNext = useCallback(() => {
    if (stepIdx < SPOTLIGHT_STEPS.length - 1) {
      hapticTap();
      setStepIdx((prev) => prev + 1);
    } else {
      handleDismiss(true);
    }
  }, [stepIdx, handleDismiss]);

  const handlePrev = useCallback(() => {
    if (stepIdx > 0) {
      hapticTap();
      setStepIdx((prev) => prev - 1);
    }
  }, [stepIdx]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    pushDialog("onboarding-spotlight-tour", () => handleDismiss(false));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleDismiss(false);
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      popDialog("onboarding-spotlight-tour");
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, handleDismiss, handleNext, handlePrev]);

  const layout = useMemo(() => {
    const vw = hole?.vw ?? (typeof window !== "undefined" ? window.innerWidth : 390);
    const vh = hole?.vh ?? (typeof window !== "undefined" ? window.innerHeight : 844);
    const cardWidth = Math.min(352, vw - 28);

    if (!hole) {
      return {
        placement: "center" as const,
        cardWidth,
        cardLeft: Math.round((vw - cardWidth) / 2),
        cardTop: Math.round(vh * 0.22),
        cardBottom: undefined as number | undefined,
        maxHeight: Math.max(260, vh - 120),
        arrowLeft: Math.round(cardWidth / 2),
        skipAtLeft: false,
      };
    }

    const holeCenterX = hole.x + hole.w / 2;
    const spaceBelow = vh - (hole.y + hole.h) - 18;
    const spaceAbove = hole.y - 18;
    const placement: "bottom" | "top" =
      spaceBelow >= 340 || spaceBelow >= spaceAbove ? "bottom" : "top";

    const cardLeft = clamp(Math.round(holeCenterX - cardWidth / 2), 14, vw - cardWidth - 14);
    const arrowLeft = clamp(Math.round(holeCenterX - cardLeft), 28, cardWidth - 28);
    // Only move Skip to top-left when spotlight is in the top-right header bar (e.g. Search pill)
    const skipAtLeft = hole.y < 58 && hole.x + hole.w > vw - 156;

    if (placement === "bottom") {
      const cardTop = Math.min(vh - 240, hole.y + hole.h + 26);
      return {
        placement,
        cardWidth,
        cardLeft,
        cardTop,
        cardBottom: undefined as number | undefined,
        maxHeight: Math.max(220, vh - cardTop - 16),
        arrowLeft,
        skipAtLeft,
      };
    }

    const cardBottom = Math.min(vh - 80, vh - hole.y + 26);
    return {
      placement,
      cardWidth,
      cardLeft,
      cardTop: undefined as number | undefined,
      cardBottom,
      maxHeight: Math.max(220, hole.y - 72),
      arrowLeft,
      skipAtLeft,
    };
  }, [hole]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`新手漫游引导：${step.title}`}
      data-testid="onboarding-spotlight-overlay"
      data-step-id={step.id}
      data-step-index={stepIdx}
      data-tour-theme={isDark ? "dark" : "light"}
      className="fixed inset-0 z-[120] overflow-hidden select-none"
    >
      {/* 1. 全屏背景压暗蒙层 + 聚光灯镂空窗口（高亮真实 UI，其余背景暗黑） */}
      {hole ? (
        <div
          aria-hidden
          data-testid="onboarding-spotlight-hole"
          style={{
            top: hole.y,
            left: hole.x,
            width: hole.w,
            height: hole.h,
            borderRadius: hole.r,
            boxShadow: `0 0 0 9999px ${backdropColor}, inset 0 0 0 1px ${
              isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(255, 255, 255, 0.9)"
            }, 0 0 0 2.5px ${accentRing}, 0 0 30px 4px ${accentGlow}`,
            transition:
              "top 340ms cubic-bezier(0.22, 1, 0.36, 1), left 340ms cubic-bezier(0.22, 1, 0.36, 1), width 340ms cubic-bezier(0.22, 1, 0.36, 1), height 340ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 340ms ease, box-shadow 300ms ease",
          }}
          className="pointer-events-none fixed z-[121]"
        >
          {/* 呼吸脉冲外圈动效 */}
          <span
            data-testid="onboarding-spotlight-pulse"
            style={{
              borderRadius: hole.r,
              borderColor: accentRing,
            }}
            className="sp-spotlight-ripple absolute -inset-1.5 border-2"
          />
        </div>
      ) : (
        <div
          aria-hidden
          data-testid="onboarding-dark-fallback-backdrop"
          style={{ backgroundColor: backdropColor }}
          className="fixed inset-0 z-[121] backdrop-blur-[2px]"
        />
      )}

      {/* 2. 背景点击拦截层（防误触暗化区域底层元素） */}
      <div
        aria-hidden
        data-testid="onboarding-backdrop-blocker"
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="fixed inset-0 z-[122]"
      />

      {/* 3. 高亮目标可点击热区 + 指向动效光标 */}
      {hole ? (
        <button
          type="button"
          aria-label={`高亮区域：${step.shortTitle}，点击继续下一步`}
          data-testid="onboarding-spotlight-hitbox"
          onClick={handleNext}
          style={{
            top: hole.y,
            left: hole.x,
            width: hole.w,
            height: hole.h,
            borderRadius: hole.r,
          }}
          className="fixed z-[124] cursor-pointer bg-transparent focus:outline-none"
        >
          {/* 动效提示徽标（脉冲波纹 + 弹跳点击图标，靠右下/右上边缘独立悬浮） */}
          <span
            data-testid="onboarding-motion-cue"
            className={cn(
              "pointer-events-none absolute flex items-center justify-center",
              hole.x + hole.w > hole.vw - 36 ? "-left-2.5" : "-right-2.5",
              layout.placement === "bottom" ? "-bottom-2.5" : "-top-2.5",
            )}
          >
            <span className="sp-tap-wave absolute h-6 w-6 rounded-full bg-blue-500/75" />
            <span
              className={cn(
                "relative inline-flex h-7 w-7 items-center justify-center rounded-full shadow-[0_6px_18px_rgba(37,99,235,0.5)]",
                isDark
                  ? "bg-white text-blue-600 ring-2 ring-blue-400/80"
                  : "bg-blue-600 text-white ring-2 ring-white",
                layout.placement === "bottom" ? "sp-guide-bounce-up" : "sp-guide-bounce-down",
              )}
            >
              <MousePointerClick className="h-3.5 w-3.5" strokeWidth={2.4} />
            </span>
          </span>
        </button>
      ) : null}

      {/* 4. 顶部悬浮「跳过引导」胶囊按钮（白天纯白、暗黑深色，智能避让右上角目标） */}
      <button
        type="button"
        data-testid="onboarding-skip-btn"
        onClick={() => handleDismiss(false)}
        style={{
          top: "max(0.85rem, env(safe-area-inset-top, 0px))",
          backgroundColor: skipBg,
          transition: "left 280ms ease, right 280ms ease, background-color 200ms ease",
        }}
        className={cn(
          "pressable fixed z-[130] inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold shadow-lg backdrop-blur-md transition",
          isDark
            ? "text-white ring-1 ring-white/25 hover:brightness-110"
            : "text-slate-800 ring-1 ring-slate-200/90 hover:bg-white",
          layout.skipAtLeft ? "left-4" : "right-4",
        )}
      >
        <span>跳过引导</span>
        <X className="h-3.5 w-3.5 opacity-75" />
      </button>

      {/* 5. 智能定位聚光灯说明浮卡（白天模式白色面板、暗黑模式暗黑面板） */}
      <div
        key={step.id}
        data-testid="onboarding-coachmark-card"
        style={{
          width: layout.cardWidth,
          left: layout.cardLeft,
          top: layout.cardTop,
          bottom: layout.cardBottom,
          maxHeight: layout.maxHeight,
        }}
        className="sp-coachmark-enter fixed z-[126] flex flex-col overflow-visible"
      >
        {/* 指向高亮元素的方向三角（与当前白天/暗黑面板纯色无缝融合） */}
        {hole && layout.placement === "bottom" ? (
          <div
            aria-hidden
            style={{ left: layout.arrowLeft }}
            className="pointer-events-none absolute -top-1.5 z-10 -translate-x-1/2"
          >
            <div
              style={{ backgroundColor: caretBg }}
              className={cn(
                "h-3 w-3 rotate-45 rounded-[2px] border-l border-t",
                isDark ? "border-white/20" : "border-slate-200/90",
              )}
            />
          </div>
        ) : null}

        {hole && layout.placement === "top" ? (
          <div
            aria-hidden
            style={{ left: layout.arrowLeft }}
            className="pointer-events-none absolute -bottom-1.5 z-10 -translate-x-1/2"
          >
            <div
              style={{ backgroundColor: caretBg }}
              className={cn(
                "h-3 w-3 rotate-45 rounded-[2px] border-b border-r",
                isDark ? "border-white/20" : "border-slate-200/90",
              )}
            />
          </div>
        ) : null}

        <div
          data-testid="onboarding-coachmark-surface"
          style={{ backgroundColor: panelBg }}
          className={cn(
            "relative flex flex-col overflow-y-auto rounded-[24px] border p-4 backdrop-blur-xl",
            isDark
              ? "border-white/20 text-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)]"
              : "border-slate-200/90 text-slate-900 shadow-[0_24px_60px_-14px_rgba(15,23,42,0.36)]",
          )}
        >
          {/* 顶行：步骤胶囊 + 动态指向提示 + 进度计数 */}
          <div className="flex items-center justify-between gap-2">
            <span
              data-testid="onboarding-step-badge"
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                accentPill,
              )}
            >
              <StepIcon className="h-3 w-3 shrink-0" />
              <span>{step.badgeLabel}</span>
            </span>
            <span
              data-testid="onboarding-step-counter"
              className={cn(
                "inline-flex shrink-0 items-center gap-1 text-[11.5px] font-semibold tabular-nums",
                isDark ? "text-slate-300" : "text-slate-500",
              )}
            >
              {hole ? (
                layout.placement === "bottom" ? (
                  <ArrowUp
                    className={cn(
                      "h-3 w-3 sp-guide-bounce-up",
                      isDark ? "text-blue-300" : "text-blue-600",
                    )}
                  />
                ) : (
                  <ArrowDown
                    className={cn(
                      "h-3 w-3 sp-guide-bounce-down",
                      isDark ? "text-blue-300" : "text-blue-600",
                    )}
                  />
                )
              ) : null}
              <span>
                {stepIdx + 1} / {SPOTLIGHT_STEPS.length}
              </span>
            </span>
          </div>

          {/* 标题与引导文案 */}
          <div className="mt-2.5">
            <h3
              className={cn(
                "text-[16px] font-bold tracking-tight",
                isDark ? "text-white" : "text-slate-900",
              )}
            >
              {step.title}
            </h3>
            <p
              className={cn(
                "mt-1 text-[12.5px] leading-relaxed",
                isDark ? "text-slate-300" : "text-slate-600",
              )}
            >
              {step.subtitle}
            </p>
          </div>

          {/* 紧凑示例预览图（第 1-3 步真实界面效果） */}
          {step.image ? (
            <div
              className={cn(
                "mt-3 overflow-hidden rounded-2xl border shadow-xs",
                isDark ? "border-white/15 bg-slate-950" : "border-slate-200/90 bg-slate-50",
              )}
            >
              <img
                src={step.image}
                alt={step.title}
                data-testid="onboarding-step-preview-img"
                className="block h-[126px] w-full object-cover"
              />
            </div>
          ) : null}

          {/* 能力要点标签 + 直达体验快捷入口 */}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {step.tags.map((tag) => (
                <span
                  key={tag}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                    isDark ? "bg-white/10 text-slate-200" : "bg-slate-100 text-slate-700",
                  )}
                >
                  {tag}
                </span>
              ))}
            </div>
            {ctaHref && stepIdx < SPOTLIGHT_STEPS.length - 1 ? (
              <button
                type="button"
                data-testid="onboarding-try-now-btn"
                onClick={() => {
                  writeOnboardingTourSeen(true);
                  hapticTap();
                  onClose();
                  router.push(ctaHref);
                }}
                className={cn(
                  "pressable inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1 transition",
                  isDark
                    ? "bg-blue-500/20 text-blue-300 ring-blue-400/35 hover:bg-blue-500/30"
                    : "bg-blue-50 text-blue-600 ring-blue-200/90 hover:bg-blue-100",
                )}
              >
                <span>{step.ctaLabel}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            ) : null}
          </div>

          {/* 底部进度条指示点 + 单行不换行翻页按钮 */}
          <div
            className={cn(
              "mt-3 flex items-center justify-between gap-2 border-t pt-3",
              isDark ? "border-white/12" : "border-slate-200/80",
            )}
          >
            {/* 步骤进度圆点（可点切） */}
            <div className="flex shrink-0 items-center gap-1.5" role="tablist" aria-label="引导步骤">
              {SPOTLIGHT_STEPS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === stepIdx}
                  aria-label={`第 ${idx + 1} 步：${item.shortTitle}`}
                  data-testid={`onboarding-dot-${idx}`}
                  onClick={() => {
                    hapticTap();
                    setStepIdx(idx);
                  }}
                  className={cn(
                    "h-2 rounded-full transition-all duration-200",
                    idx === stepIdx
                      ? isDark
                        ? "w-6 bg-blue-400"
                        : "w-6 bg-blue-600"
                      : idx < stepIdx
                        ? isDark
                          ? "w-2 bg-blue-400/55"
                          : "w-2 bg-blue-600/45"
                        : isDark
                          ? "w-2 bg-white/25 hover:bg-white/45"
                          : "w-2 bg-slate-300 hover:bg-slate-400",
                  )}
                />
              ))}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {stepIdx > 0 ? (
                <button
                  type="button"
                  data-testid="onboarding-prev-btn"
                  onClick={handlePrev}
                  className={cn(
                    "pressable inline-flex min-h-[36px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl px-3 text-[12.5px] font-medium transition",
                    isDark
                      ? "bg-white/10 text-slate-200 hover:bg-white/18"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200/80",
                  )}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>上一步</span>
                </button>
              ) : null}

              <button
                type="button"
                data-testid={
                  stepIdx < SPOTLIGHT_STEPS.length - 1
                    ? "onboarding-next-btn"
                    : "onboarding-finish-btn"
                }
                onClick={handleNext}
                className="liquid-glass-primary pressable inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-4 text-[12.5px] font-semibold text-white"
              >
                <span>
                  {stepIdx < SPOTLIGHT_STEPS.length - 1 ? "下一步" : "开始使用"}
                </span>
                {stepIdx < SPOTLIGHT_STEPS.length - 1 ? (
                  <ChevronRight className="h-3.5 w-3.5" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
