"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Coffee, Pause, Play, Timer } from "lucide-react";

import {
  FOCUS_TIMER_EVENT,
  FOCUS_TIMER_STORAGE_KEY,
  type PersistedTimerState,
} from "@/components/focus-pomodoro-bar";
import { createFocusSession } from "@/lib/api";
import { hapticSuccess, hapticTap } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import { useGlobalRecorder } from "@/providers/global-recorder-provider";

const TOP_LEVEL_PATHS = new Set(["/", "/timetable", "/agent", "/settings"]);

/** 将剩余专注秒数格式化为 MM:SS 倒计时显示字符串。 */
function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** 通过 Web Audio API 播放柔和的番茄钟结束提示音。 */
function playGentleChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(659.25, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.56);
  } catch {
    // ignore audio restriction
  }
}

/** UI 组件：跨页悬浮专注番茄钟胶囊（离开复习页看笔记/课件时依然可见可控，自然到期自动打卡入库）。 */
export function FloatingFocusBar() {
  const pathname = usePathname();
  const { status: recorderStatus } = useGlobalRecorder();
  const [timerState, setTimerState] = useState<PersistedTimerState | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [doneBanner, setDoneBanner] = useState<string | null>(null);
  const loggedTargetRef = useRef<number | null>(null);

  const readState = useCallback(() => {
    try {
      const raw = window.localStorage.getItem(FOCUS_TIMER_STORAGE_KEY);
      if (!raw) {
        setTimerState(null);
        return;
      }
      const parsed = JSON.parse(raw) as PersistedTimerState;
      if (!parsed || parsed.status === "idle") {
        setTimerState(null);
        return;
      }
      setTimerState(parsed);
      if (parsed.status === "running" && parsed.targetEndMs) {
        setRemainingMs(Math.max(0, parsed.targetEndMs - Date.now()));
      } else {
        setRemainingMs(Math.max(0, parsed.remainingMs || 0));
      }
    } catch {
      setTimerState(null);
    }
  }, []);

  useEffect(() => {
    readState();
    const onSync = () => readState();
    window.addEventListener(FOCUS_TIMER_EVENT, onSync);
    window.addEventListener("storage", onSync);
    return () => {
      window.removeEventListener(FOCUS_TIMER_EVENT, onSync);
      window.removeEventListener("storage", onSync);
    };
  }, [readState]);

  const finishBackgroundFocus = useCallback(async (state: PersistedTimerState) => {
    if (state.targetEndMs && loggedTargetRef.current === state.targetEndMs) return;
    loggedTargetRef.current = state.targetEndMs ?? Date.now();
    const mins = state.plannedMinutes || 25;
    const cleared: PersistedTimerState = {
      ...state,
      status: "idle",
      targetEndMs: null,
      remainingMs: mins * 60 * 1000,
      startedAtIso: null,
    };
    try {
      window.localStorage.setItem(FOCUS_TIMER_STORAGE_KEY, JSON.stringify(cleared));
      window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT));
    } catch {
      // ignore
    }
    setTimerState(null);
    playGentleChime();
    if (state.mode === "short_break") {
      setDoneBanner("短休结束，准备下一轮专注吧！");
      window.setTimeout(() => setDoneBanner(null), 4000);
      return;
    }
    try {
      const safeSecs = Math.max(60, mins * 60);
      await createFocusSession({
        courseId: state.courseId || null,
        courseName: state.courseName || "自主复习",
        mode: state.mode,
        label: `专注计时 · ${state.courseName || "自主复习"}`,
        plannedMinutes: mins,
        durationSeconds: safeSecs,
        completed: true,
        source: "standalone",
        startedAt: state.startedAtIso || new Date(Date.now() - safeSecs * 1000).toISOString(),
        endedAt: new Date(state.targetEndMs ?? Date.now()).toISOString(),
      });
      hapticSuccess();
      setDoneBanner(`番茄专注已完成，已自动记录 ${mins} 分钟！`);
      window.setTimeout(() => setDoneBanner(null), 4500);
    } catch {
      // ignore offline failure
    }
  }, []);

  // 在非 /review 页面时持续推进倒计时并在自然结束时自动打卡
  useEffect(() => {
    if (pathname === "/review" || !timerState || timerState.status !== "running" || !timerState.targetEndMs) {
      return;
    }
    const tick = () => {
      const left = Math.max(0, (timerState.targetEndMs ?? 0) - Date.now());
      setRemainingMs(left);
      if (left <= 0) {
        void finishBackgroundFocus(timerState);
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [finishBackgroundFocus, pathname, timerState]);

  const togglePause = () => {
    if (!timerState) return;
    hapticTap();
    let next: PersistedTimerState;
    if (timerState.status === "running") {
      const left = timerState.targetEndMs ? Math.max(0, timerState.targetEndMs - Date.now()) : remainingMs;
      next = { ...timerState, status: "paused", remainingMs: left, targetEndMs: null };
    } else {
      const base = remainingMs > 0 ? remainingMs : (timerState.plannedMinutes || 25) * 60 * 1000;
      next = { ...timerState, status: "running", remainingMs: base, targetEndMs: Date.now() + base };
    }
    try {
      window.localStorage.setItem(FOCUS_TIMER_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT));
    } catch {
      // ignore
    }
    setTimerState(next);
  };

  if (pathname === "/review") return null;

  const hasMobileDock = TOP_LEVEL_PATHS.has(pathname);
  const recorderVisible = recorderStatus !== "idle" && pathname !== "/capture" && pathname !== "/meetings";
  const bottomClass = recorderVisible
    ? hasMobileDock
      ? "bottom-[calc(9.25rem+env(safe-area-inset-bottom))] lg:bottom-20"
      : "bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-20"
    : hasMobileDock
      ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-5"
      : "bottom-[calc(1rem+env(safe-area-inset-bottom))] lg:bottom-5";

  if (doneBanner) {
    return (
      <div
        role="status"
        className={cn(
          "pointer-events-none fixed left-3 right-3 z-40 mx-auto max-w-[360px] animate-rise-in lg:left-auto lg:right-6",
          bottomClass,
        )}
      >
        <div className="liquid-glass-pill pointer-events-auto flex items-center gap-2 rounded-full border border-emerald-500/35 px-4 py-2.5 text-[12.5px] font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="truncate">{doneBanner}</span>
        </div>
      </div>
    );
  }

  if (!timerState) return null;
  const isBreak = timerState.mode === "short_break";

  return (
    <div
      data-testid="floating-focus-bar"
      className={cn(
        "pointer-events-none fixed left-3 right-3 z-40 mx-auto max-w-[320px] animate-rise-in lg:left-auto lg:right-6 lg:w-[290px]",
        bottomClass,
      )}
    >
      <div className="liquid-glass-pill pointer-events-auto flex items-center justify-between gap-2 rounded-full border border-rose-500/25 px-3 py-1.5">
        <Link
          href="/review?focus=1"
          className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 pl-0.5 hover:opacity-90"
          title="回到专注计时器"
        >
          <span
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
              isBreak
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-600 dark:text-rose-300",
            )}
          >
            {isBreak ? <Coffee className="h-4 w-4" /> : <Timer className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[13.5px] font-bold tabular-nums text-fg">
                {formatClock(remainingMs / 1000)}
              </span>
              <span className="text-[11px] font-medium text-fg-subtle">
                {timerState.status === "paused" ? "已暂停" : isBreak ? "短休中" : "专注中"}
              </span>
            </div>
            <p className="truncate text-[10.5px] text-fg-subtle">{timerState.courseName || "自主复习"}</p>
          </div>
        </Link>

        <button
          type="button"
          onClick={togglePause}
          aria-label={timerState.status === "running" ? "暂停专注" : "继续专注"}
          className="pressable inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-muted/85 text-fg hover:bg-surface-muted dark:bg-white/10"
        >
          {timerState.status === "running" ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>
      </div>
    </div>
  );
}
