"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coffee,
  Flame,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
} from "lucide-react";

import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { createFocusSession, errorMessage, fetchFocusSummary } from "@/lib/api";
import { hapticSuccess, hapticTap } from "@/lib/haptics";
import type { FocusSummaryOut } from "@/lib/types";
import { cn } from "@/lib/utils";

type FocusModeKey = "pomodoro" | "deep" | "quick" | "short_break";

interface PresetSpec {
  key: FocusModeKey;
  label: string;
  shortLabel: string;
  minutes: number;
  isBreak?: boolean;
}

const PRESETS: PresetSpec[] = [
  { key: "pomodoro", label: "标准番茄", shortLabel: "25m 番茄", minutes: 25 },
  { key: "deep", label: "深度刷题", shortLabel: "45m 深度", minutes: 45 },
  { key: "quick", label: "快速复盘", shortLabel: "15m 速刷", minutes: 15 },
  { key: "short_break", label: "短休放松", shortLabel: "5m 短休", minutes: 5, isBreak: true },
];

export const FOCUS_TIMER_STORAGE_KEY = "scholarpulse_focus_timer_v1";
export const FOCUS_TIMER_EVENT = "sp:focus-timer-changed";

export interface PersistedTimerState {
  mode: FocusModeKey;
  plannedMinutes: number;
  courseId: string;
  courseName: string;
  status: "idle" | "running" | "paused";
  targetEndMs: number | null;
  remainingMs: number;
  startedAtIso: string | null;
}

const STORAGE_KEY = FOCUS_TIMER_STORAGE_KEY;

/** 格式化clock。 */
function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** 处理playgentlechime。 */
function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
    // Ignore autoplay/audio restrictions
  }
}

/** UI 组件：渲染专注番茄钟番茄钟工具栏界面与交互。 */
export function FocusPomodoroBar({
  courses,
  defaultCourseId,
  defaultExpanded = false,
  source = "review",
}: {
  courses: Array<{ id: string; name: string }>;
  defaultCourseId?: string | null;
  defaultExpanded?: boolean;
  source?: "review" | "sprint" | "flashcards" | "standalone";
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [mode, setMode] = useState<FocusModeKey>("pomodoro");
  const [plannedMinutes, setPlannedMinutes] = useState(25);
  const [selectedCourseId, setSelectedCourseId] = useState<string>(defaultCourseId || "");
  const [status, setStatus] = useState<"idle" | "running" | "paused">("idle");
  const [remainingMs, setRemainingMs] = useState(25 * 60 * 1000);
  const [targetEndMs, setTargetEndMs] = useState<number | null>(null);
  const [startedAtIso, setStartedAtIso] = useState<string | null>(null);

  const [summary, setSummary] = useState<FocusSummaryOut | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const completionLockRef = useRef(false);
  const hydratedRef = useRef(false);

  const activePreset = useMemo(
    () => PRESETS.find((p) => p.key === mode) ?? PRESETS[0],
    [mode],
  );

  const selectedCourseName = useMemo(() => {
    if (!selectedCourseId) return "自主复习";
    return courses.find((c) => c.id === selectedCourseId)?.name || "自主复习";
  }, [courses, selectedCourseId]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await fetchFocusSummary(7);
      setSummary(res);
    } catch {
      // Non-blocking when offline
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  // Restore active timer state from localStorage (and auto-record if expired while off-page)
  useEffect(() => {
    const syncFromStorage = () => {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          hydratedRef.current = true;
          return;
        }
        const saved = JSON.parse(raw) as PersistedTimerState;
        if (!saved || !saved.mode) {
          hydratedRef.current = true;
          return;
        }
        const preset = PRESETS.find((p) => p.key === saved.mode) ?? PRESETS[0];
        const mins = saved.plannedMinutes || preset.minutes || 25;
        setMode(saved.mode);
        setPlannedMinutes(mins);
        if (saved.courseId) setSelectedCourseId(saved.courseId);
        setStartedAtIso(saved.startedAtIso || null);
        if (saved.status === "running" && saved.targetEndMs) {
          const left = Math.max(0, saved.targetEndMs - Date.now());
          if (left > 0) {
            setRemainingMs(left);
            setTargetEndMs(saved.targetEndMs);
            setStatus("running");
          } else {
            // 切页期间番茄钟已自然走完：立即重置存储并补记本次专注时长，不再静默丢弃
            const cleared: PersistedTimerState = {
              ...saved,
              status: "idle",
              targetEndMs: null,
              remainingMs: mins * 60 * 1000,
              startedAtIso: null,
            };
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleared));
            setRemainingMs(mins * 60 * 1000);
            setTargetEndMs(null);
            setStatus("idle");
            setStartedAtIso(null);
            if (!completionLockRef.current) {
              completionLockRef.current = true;
              playGentleChime();
              if (!preset.isBreak) {
                const safeSecs = Math.max(60, mins * 60);
                void createFocusSession({
                  courseId: saved.courseId || null,
                  courseName: saved.courseName || "自主复习",
                  mode: saved.mode,
                  label: `${preset.label} · ${saved.courseName || "自主复习"}`,
                  plannedMinutes: mins,
                  durationSeconds: safeSecs,
                  completed: true,
                  source,
                  startedAt: saved.startedAtIso || new Date(Date.now() - safeSecs * 1000).toISOString(),
                  endedAt: new Date(saved.targetEndMs).toISOString(),
                })
                  .then(() => {
                    hapticSuccess();
                    setToast(`后台专注已完成，已补记 ${mins} 分钟到学习统计！`);
                    return loadSummary();
                  })
                  .catch(() => null);
              }
            }
          }
        } else if (saved.status === "paused") {
          setRemainingMs(Math.max(0, saved.remainingMs || mins * 60 * 1000));
          setTargetEndMs(null);
          setStatus("paused");
        } else {
          setRemainingMs(mins * 60 * 1000);
          setTargetEndMs(null);
          setStatus("idle");
        }
      } catch {
        // Ignore corrupt storage
      } finally {
        hydratedRef.current = true;
      }
    };
    syncFromStorage();
    const onExternalChange = () => syncFromStorage();
    window.addEventListener(FOCUS_TIMER_EVENT, onExternalChange);
    return () => window.removeEventListener(FOCUS_TIMER_EVENT, onExternalChange);
  }, [loadSummary, source]);

  // Persist timer snapshot
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      const payload: PersistedTimerState = {
        mode,
        plannedMinutes,
        courseId: selectedCourseId,
        courseName: selectedCourseName,
        status,
        targetEndMs,
        remainingMs,
        startedAtIso,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT));
    } catch {
      // Ignore storage quota issues
    }
  }, [mode, plannedMinutes, selectedCourseId, selectedCourseName, status, targetEndMs, remainingMs, startedAtIso]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const recordFocusToBackend = useCallback(
    async (durationSeconds: number, completed: boolean) => {
      if (activePreset.isBreak) {
        showToast("短休结束，准备开启下一个专注番茄吧！");
        return;
      }
      const safeSecs = Math.max(60, Math.round(durationSeconds));
      setSaving(true);
      try {
        await createFocusSession({
          courseId: selectedCourseId || null,
          courseName: selectedCourseName,
          mode,
          label: `${activePreset.label} · ${selectedCourseName}`,
          plannedMinutes,
          durationSeconds: safeSecs,
          completed,
          source,
          startedAt: startedAtIso || new Date(Date.now() - safeSecs * 1000).toISOString(),
          endedAt: new Date().toISOString(),
        });
        const mins = Math.max(1, Math.round(safeSecs / 60));
        hapticSuccess();
        showToast(`已记录 ${mins} 分钟专注时长到学习统计！`);
        await loadSummary();
      } catch (err) {
        showToast(errorMessage(err).message);
      } finally {
        setSaving(false);
      }
    },
    [
      activePreset.isBreak,
      activePreset.label,
      loadSummary,
      mode,
      plannedMinutes,
      selectedCourseId,
      selectedCourseName,
      showToast,
      source,
      startedAtIso,
    ],
  );

  // Tick countdown while running
  useEffect(() => {
    if (status !== "running" || !targetEndMs) return;
    completionLockRef.current = false;
    const tick = () => {
      const left = Math.max(0, targetEndMs - Date.now());
      setRemainingMs(left);
      if (left <= 0 && !completionLockRef.current) {
        completionLockRef.current = true;
        setStatus("idle");
        setTargetEndMs(null);
        setRemainingMs(plannedMinutes * 60 * 1000);
        playGentleChime();
        void recordFocusToBackend(plannedMinutes * 60, true);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [plannedMinutes, recordFocusToBackend, status, targetEndMs]);

  /** 切换番茄钟专注时长预设并同步更新计时器状态。 */
  function handleSelectPreset(preset: PresetSpec) {
    setMode(preset.key);
    setPlannedMinutes(preset.minutes);
    setRemainingMs(preset.minutes * 60 * 1000);
    setTargetEndMs(null);
    setStatus("idle");
    setStartedAtIso(null);
  }

  /** 启动、暂停或恢复当前番茄专注计时会话。 */
  function handleStartOrPause() {
    hapticTap();
    if (status === "running") {
      const left = targetEndMs ? Math.max(0, targetEndMs - Date.now()) : remainingMs;
      setRemainingMs(left);
      setTargetEndMs(null);
      setStatus("paused");
      return;
    }
    const baseMs = remainingMs > 0 ? remainingMs : plannedMinutes * 60 * 1000;
    setRemainingMs(baseMs);
    setTargetEndMs(Date.now() + baseMs);
    if (!startedAtIso || status === "idle") {
      setStartedAtIso(new Date().toISOString());
    }
    setStatus("running");
  }

  /** 重置当前番茄专注计时器至所选预设初始时长。 */
  function handleReset() {
    setStatus("idle");
    setTargetEndMs(null);
    setRemainingMs(plannedMinutes * 60 * 1000);
    setStartedAtIso(null);
  }

  /** 提前结束当前番茄专注并将已专注时长上报记入学习统计。 */
  async function handleFinishAndLog(logFullPresetIfShort = false) {
    const totalMs = plannedMinutes * 60 * 1000;
    const elapsedSec = Math.round(Math.max(0, totalMs - remainingMs) / 1000);
    if (elapsedSec < 60 && !logFullPresetIfShort) {
      showToast("当前专注未满 1 分钟；满 1 分钟或点击「完成打卡」即可计入学习统计。");
      return;
    }
    const finalSecs = elapsedSec >= 60 ? elapsedSec : plannedMinutes * 60;
    const isFull = elapsedSec >= totalMs / 1000 - 5 || logFullPresetIfShort;
    setStatus("idle");
    setTargetEndMs(null);
    setRemainingMs(totalMs);
    setStartedAtIso(null);
    await recordFocusToBackend(finalSecs, isFull);
  }

  const totalMs = plannedMinutes * 60 * 1000;
  const elapsedSec = Math.max(0, Math.floor((totalMs - remainingMs) / 1000));
  const progressRatio = totalMs > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / totalMs)) : 0;
  const ringRadius = 64;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progressRatio);

  return (
    <section
      aria-label="复习专注番茄钟"
      data-testid="focus-pomodoro-bar"
      className={cn(
        "overflow-hidden rounded-[20px] border transition-colors",
        status === "running"
          ? activePreset.isBreak
            ? "border-emerald-500/30 bg-gradient-to-r from-emerald-500/10 via-surface to-surface shadow-[var(--sp-shadow-card)] dark:border-emerald-400/30 dark:from-emerald-500/18 dark:via-surface dark:to-surface"
            : "border-rose-500/30 bg-gradient-to-r from-rose-500/10 via-surface to-surface shadow-[var(--sp-shadow-card)] dark:border-rose-400/30 dark:from-rose-500/18 dark:via-surface dark:to-surface"
          : "border-stroke/65 bg-surface shadow-[var(--sp-shadow-card)] dark:border-white/10",
      )}
    >
      {/* 精简顶栏（始终可见，不遮挡刷闪卡） */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          data-testid="focus-expand-btn"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
              activePreset.isBreak
                ? "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300"
                : "bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
            )}
          >
            {activePreset.isBreak ? <Coffee className="h-4 w-4" /> : <Timer className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                data-testid="focus-clock-display"
                className="font-mono text-[16px] font-bold leading-none tabular-nums text-fg"
              >
                {formatClock(remainingMs / 1000)}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-[1px] text-[10.5px] font-semibold",
                  status === "running"
                    ? activePreset.isBreak
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    : "bg-surface-muted text-fg-muted dark:bg-white/10",
                )}
              >
                {status === "running"
                  ? activePreset.isBreak
                    ? "短休中"
                    : "专注中"
                  : status === "paused"
                    ? "已暂停"
                    : activePreset.label}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-fg-muted">
              {summary && summary.todayMinutes > 0
                ? `今日已专注 ${summary.todayMinutes} 分钟 · ${summary.todayPomodoros} 个番茄`
                : `${selectedCourseName} · 专注时长自动计入学习统计`}
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="focus-toggle-btn"
            onClick={handleStartOrPause}
            className={cn(
              "pressable inline-flex h-8 items-center gap-1 rounded-full px-3 text-[12px] font-semibold transition",
              status === "running"
                ? "bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:bg-amber-500/20 dark:text-amber-300"
                : "liquid-glass-primary",
            )}
          >
            {status === "running" ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                <span>暂停</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{status === "paused" ? "继续" : "开始专注"}</span>
              </>
            )}
          </button>

          <button
            type="button"
            aria-label={expanded ? "收起番茄钟面板" : "展开番茄钟面板"}
            onClick={() => setExpanded((prev) => !prev)}
            className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-surface-muted/80 text-fg-muted hover:text-fg dark:bg-white/10"
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {toast ? (
        <div
          role="status"
          data-testid="focus-toast"
          className="mx-3.5 mb-2.5 flex items-center gap-1.5 rounded-xl bg-emerald-500/12 px-3 py-1.5 text-[11.5px] font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{toast}</span>
        </div>
      ) : null}

      {/* 展开后的完整番茄钟交互面板 */}
      {expanded ? (
        <div
          data-testid="focus-expanded-panel"
          className="space-y-3.5 border-t border-stroke/50 px-4 pb-4 pt-3.5 dark:border-white/10"
        >
          {/* 4 档时长预设 */}
          <div className="grid grid-cols-4 gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                data-testid={`focus-preset-${preset.key}`}
                onClick={() => handleSelectPreset(preset)}
                className={cn(
                  "pressable rounded-xl py-1.5 text-[11.5px] font-semibold transition",
                  mode === preset.key
                    ? preset.isBreak
                      ? "bg-emerald-600 text-white"
                      : "bg-rose-600 text-white"
                    : "bg-surface-muted/80 text-fg-muted hover:text-fg dark:bg-white/8",
                )}
              >
                {preset.shortLabel}
              </button>
            ))}
          </div>

          {/* 环形计时表盘 */}
          <div className="flex flex-col items-center justify-center py-1">
            <div className="relative flex h-[156px] w-[156px] items-center justify-center">
              <svg className="h-full w-full -rotate-90" viewBox="0 0 156 156" aria-hidden>
                <circle
                  cx="78"
                  cy="78"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  className="text-surface-muted dark:text-white/10"
                />
                <circle
                  cx="78"
                  cy="78"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className={cn(
                    "transition-[stroke-dashoffset] duration-300",
                    activePreset.isBreak ? "text-emerald-500" : "text-rose-500",
                  )}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-[30px] font-bold leading-none tracking-tight tabular-nums text-fg">
                  {formatClock(remainingMs / 1000)}
                </span>
                <span className="mt-1.5 text-[11px] font-medium text-fg-muted">
                  {elapsedSec > 0 ? `已专注 ${formatClock(elapsedSec)}` : activePreset.label}
                </span>
              </div>
            </div>
          </div>

          {/* 关联学科选择胶囊（时长自动归入对应课程统计） */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-fg-subtle">
              <span>关联复习科目</span>
              <span className="font-medium text-fg-muted">{selectedCourseName}</span>
            </div>
            <ScrollFadeStrip innerClassName="gap-1.5 pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCourseId("")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                  !selectedCourseId
                    ? "bg-primary text-white"
                    : "bg-surface-muted text-fg-muted hover:text-fg dark:bg-white/10",
                )}
              >
                自主复习
              </button>
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCourseId(c.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                    selectedCourseId === c.id
                      ? "bg-primary text-white"
                      : "bg-surface-muted text-fg-muted hover:text-fg dark:bg-white/10",
                  )}
                >
                  {c.name}
                </button>
              ))}
            </ScrollFadeStrip>
          </div>

          {/* 控制按钮行 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleStartOrPause}
              className="liquid-glass-primary pressable inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold"
            >
              {status === "running" ? (
                <>
                  <Pause className="h-4 w-4" />
                  <span>暂停计时</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>{status === "paused" ? "继续专注" : "开始专注"}</span>
                </>
              )}
            </button>

            {!activePreset.isBreak ? (
              <button
                type="button"
                data-testid="focus-complete-btn"
                disabled={saving || (status === "idle" && elapsedSec === 0)}
                onClick={() => void handleFinishAndLog(elapsedSec < 60)}
                title={status === "idle" && elapsedSec === 0 ? "请先点击「开始专注」计时后再结束打卡" : "结束本次专注并计入统计"}
                className="pressable inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-500/18 disabled:cursor-not-allowed disabled:opacity-45 dark:text-emerald-300"
              >
                {elapsedSec >= 60 ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>结束计入</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    <span>完成打卡</span>
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              aria-label="重置计时器"
              onClick={handleReset}
              className="pressable inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-stroke/70 bg-surface text-fg-muted hover:text-fg dark:border-white/12"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          {/* 今日/本周专注统计条 + 直达学习统计 */}
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-surface-muted/65 px-3 py-2 text-[11.5px] dark:bg-white/[0.05]">
            <div className="flex flex-wrap items-center gap-2.5 text-fg-muted">
              <span className="inline-flex items-center gap-1 font-medium text-fg">
                <Flame className="h-3.5 w-3.5 text-orange-500" />
                今日 <strong className="tabular-nums">{summary?.todayMinutes ?? 0}</strong> 分钟
              </span>
              <span className="tabular-nums">本周 {summary?.weekMinutes ?? 0} 分钟</span>
              <span className="tabular-nums">连续 {summary?.streakDays ?? 0} 天</span>
            </div>
            <Link
              href="/analytics"
              data-testid="focus-to-analytics-link"
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>学习统计</span>
            </Link>
          </div>
        </div>
      ) : null}
    </section>
  );
}
