"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  HelpCircle,
  Pause,
  Play,
  Square,
} from "lucide-react";

import { useGlobalRecorder } from "@/providers/global-recorder-provider";
import { cn, formatClock } from "@/lib/utils";

const TOP_LEVEL_PATHS = new Set(["/", "/timetable", "/agent", "/settings"]);

/** UI 组件：跨页悬浮灵动岛液态玻璃录音条。 */
export function FloatingRecorderBar() {
  const pathname = usePathname();
  const {
    status,
    mode,
    returnHref,
    isExternal,
    sessionTitle,
    courseName,
    elapsedMs,
    pauseRecording,
    resumeRecording,
    stopRecording,
    tagDoubt,
  } = useGlobalRecorder();

  const [tagged, setTagged] = useState(false);

  // 未录音、或用户已停留在对应的录音主页面时隐藏悬浮条
  if (
    status === "idle" ||
    (mode === "capture" && pathname === "/capture") ||
    (mode === "meeting" && pathname === "/meetings")
  ) {
    return null;
  }

  const hasMobileDock = TOP_LEVEL_PATHS.has(pathname);

  /** 在全局悬浮录音条中一键记录当前时间点的课堂疑问标记。 */
  async function handleTagDoubt(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    await tagDoubt("此处有疑问");
    setTagged(true);
    setTimeout(() => setTagged(false), 1500);
  }

  return (
    <div
      data-testid="floating-recorder-bar"
      className={cn(
        "pointer-events-none fixed left-3 right-3 z-40 mx-auto max-w-[400px] animate-rise-in lg:bottom-5 lg:left-auto lg:right-6 lg:w-[360px]",
        hasMobileDock
          ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(1rem+env(safe-area-inset-bottom))]",
      )}
    >
      <div className="liquid-glass-pill pointer-events-auto flex items-center justify-between gap-2 rounded-full border border-rose-500/35 px-3 py-1.5 shadow-[0_14px_34px_-10px_rgba(225,29,72,0.28)]">
        {/* 状态与课堂信息（点击直达录音现场） */}
        <Link
          href={returnHref || (mode === "meeting" ? "/meetings" : "/capture")}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 pl-1 hover:opacity-90"
          title="点击返回录音现场"
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {status === "recording" ? (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500/75" />
            ) : null}
            <span
              className={cn(
                "relative inline-flex h-2.5 w-2.5 rounded-full",
                status === "recording" ? "bg-rose-500" : "bg-amber-500",
              )}
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-semibold text-rose-600 dark:text-rose-400">
                {status === "recording"
                  ? mode === "meeting"
                    ? "会议录音"
                    : "录课中"
                  : "已暂停"}
              </span>
              <span className="font-mono text-[12px] font-bold tabular-nums text-fg">
                {formatClock(elapsedMs)}
              </span>
            </div>
            <p className="truncate text-[11px] text-fg-subtle">
              {courseName} · {sessionTitle}
            </p>
          </div>
        </Link>

        {/* 快捷操作按钮（最小 44px 触控热区） */}
        <div className="flex shrink-0 items-center gap-1">
          {mode === "capture" ? (
            <button
              type="button"
              onClick={handleTagDoubt}
              className={cn(
                "pressable inline-flex min-h-[40px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition",
                tagged
                  ? "bg-amber-500 text-white"
                  : "bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300",
              )}
              title="一键标记疑问"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{tagged ? "已记" : "疑问"}</span>
            </button>
          ) : null}

          {!isExternal ? (
            <>
              {status === "recording" ? (
                <button
                  type="button"
                  onClick={pauseRecording}
                  aria-label="暂停录音"
                  className="pressable inline-flex h-10 w-10 items-center justify-center rounded-full bg-surface-muted/85 text-fg transition hover:bg-surface-muted dark:bg-white/10"
                  title="暂停录音"
                >
                  <Pause className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resumeRecording}
                  aria-label="继续录音"
                  className="liquid-glass-primary pressable inline-flex h-10 w-10 items-center justify-center rounded-full"
                  title="继续录音"
                >
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void stopRecording()}
                aria-label="结束并保存录音"
                className="pressable inline-flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/12 text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-400"
                title="结束并保存录音"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
