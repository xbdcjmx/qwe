"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, MoreHorizontal, Trash2 } from "lucide-react";

import type { SessionSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

const REVEAL_WIDTH = 76;
const LONG_PRESS_MS = 480;

/** 格式化课堂实录meta时长。 */
function formatSessionMetaDuration(durationMs?: number | null): string | null {
  if (!durationMs || durationMs <= 0) return null;
  const totalSec = Math.round(durationMs / 1000);
  if (totalSec < 60) return `${Math.max(1, totalSec)} 秒`;
  return `${Math.round(totalSec / 60)} 分钟`;
}

/** UI 组件：渲染左滑操作课堂实录列表项界面与交互。 */
export function SwipeableSessionRow({
  session,
  isSwipedOpen,
  onSwipeOpenChange,
  onOpen,
  onOpenReview,
  onRequestDelete,
  onLongPressMenu,
}: {
  session: SessionSummary;
  isSwipedOpen: boolean;
  onSwipeOpenChange: (open: boolean) => void;
  onOpen: () => void;
  onOpenReview: () => void;
  onRequestDelete: () => void;
  onLongPressMenu: () => void;
}) {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const horizontalLockRef = useRef<boolean | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const suppressedClickRef = useRef(false);

  const pendingCount = session.needsReviewCount || 0;
  const durationLabel = formatSessionMetaDuration(session.durationMs);
  const translateX = dragOffset !== null ? dragOffset : isSwipedOpen ? -REVEAL_WIDTH : 0;
  const revealVisible = isSwipedOpen || (dragOffset !== null && dragOffset < -2);

  /** 取消尚未触发的长按定时器，防止滑动或抬手后误触操作菜单。 */
  function clearLongPress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  useEffect(() => clearLongPress, []);

  /** 记录课堂列表项触摸起点并启动移动端长按菜单检测。 */
  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    // 避让手机屏幕左右 24px 系统边缘返回手势区
    if (typeof window !== "undefined" && (t.clientX < 24 || t.clientX > window.innerWidth - 24)) {
      startXRef.current = null;
      startYRef.current = null;
      return;
    }
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    horizontalLockRef.current = null;
    suppressedClickRef.current = false;

    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      suppressedClickRef.current = true;
      onSwipeOpenChange(false);
      onLongPressMenu();
    }, LONG_PRESS_MS);
  }

  /** 跟踪水平左滑位移以平滑展开右侧删除操作按钮。 */
  function handleTouchMove(e: React.TouchEvent) {
    if (startXRef.current === null || startYRef.current === null || e.touches.length !== 1) {
      return;
    }
    const dx = e.touches[0].clientX - startXRef.current;
    const dy = e.touches[0].clientY - startYRef.current;

    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearLongPress();
    }

    if (horizontalLockRef.current === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      horizontalLockRef.current = Math.abs(dx) > Math.abs(dy) * 1.1;
    }
    if (!horizontalLockRef.current) return;

    const base = isSwipedOpen ? -REVEAL_WIDTH : 0;
    const next = Math.max(-REVEAL_WIDTH - 12, Math.min(0, base + dx));
    setDragOffset(next);
    if (Math.abs(dx) > 10) {
      suppressedClickRef.current = true;
    }
  }

  /** 在手指抬起时根据左滑距离吸附展开或自动回弹复位。 */
  function handleTouchEnd() {
    clearLongPress();
    if (dragOffset !== null) {
      const shouldOpen = dragOffset <= -REVEAL_WIDTH * 0.45;
      onSwipeOpenChange(shouldOpen);
      setDragOffset(null);
    }
    startXRef.current = null;
    startYRef.current = null;
    horizontalLockRef.current = null;
  }

  /** 处理列表项点击事件：若当前处于左滑展开态则优先收起，否则进入详情。 */
  function handleRowClick() {
    if (suppressedClickRef.current) {
      suppressedClickRef.current = false;
      return;
    }
    if (isSwipedOpen) {
      onSwipeOpenChange(false);
      return;
    }
    onOpen();
  }

  return (
    <div
      data-testid={`home-session-row-${session.id}`}
      className="group relative overflow-hidden"
    >
      {/* 左滑露出的原生红色删除操作槽（静止态完全隐藏且透明，防误触且绝不透底） */}
      <div
        aria-hidden={!revealVisible}
        className={cn(
          "absolute inset-y-0 right-0 flex items-stretch transition-opacity duration-150",
          revealVisible ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        style={{ width: `${REVEAL_WIDTH}px` }}
      >
        <button
          type="button"
          tabIndex={isSwipedOpen ? 0 : -1}
          data-testid={`home-session-swipe-delete-${session.id}`}
          aria-label={`删除 ${session.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onSwipeOpenChange(false);
            onRequestDelete();
          }}
          className="flex w-full flex-col items-center justify-center gap-0.5 bg-solid-danger text-[12px] font-semibold text-white transition active:brightness-95"
        >
          <Trash2 className="h-4 w-4" />
          <span>删除</span>
        </button>
      </div>

      {/* 主行内容 */}
      <div
        role="button"
        tabIndex={0}
        onClick={handleRowClick}
        onContextMenu={(e) => {
          e.preventDefault();
          onSwipeOpenChange(false);
          onLongPressMenu();
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          } else if (e.key === "Delete") {
            e.preventDefault();
            onRequestDelete();
          }
        }}
        style={{
          transform: `translateX(${translateX}px)`,
          transition: dragOffset !== null ? "none" : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className={cn(
          "relative z-10 flex touch-pan-y cursor-pointer items-center justify-between gap-3 bg-surface px-4 py-3.5 transition-colors hover:bg-surface-muted",
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h4 className="truncate text-[14.5px] font-medium text-fg">
              {session.title}
            </h4>
            {session.sessionMode === "meeting" ? (
              <span className="shrink-0 rounded-full bg-sky-500/12 px-2 py-0.5 text-[10.5px] font-medium text-sky-700 dark:text-sky-300">
                会议
              </span>
            ) : null}
            {pendingCount > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenReview();
                }}
                className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-400"
              >
                {pendingCount} 待核对
              </button>
            ) : null}
          </div>
          <p className="mt-1 text-[12px] text-fg-subtle tabular-nums">
            {session.courseName}
            {durationLabel ? ` · ${durationLabel}` : ""}
            {` · ${session.noteBlockCount} 条笔记`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* 仅桌面鼠标悬停时微弱显现的更多菜单触发器，移动端完全零干扰 */}
          <button
            type="button"
            aria-label={`更多操作 ${session.title}`}
            data-testid={`home-session-more-${session.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onLongPressMenu();
            }}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-fg-subtle opacity-0 transition hover:bg-surface-muted hover:text-fg focus:opacity-100 group-hover:opacity-100 lg:inline-flex"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle/70" />
        </div>
      </div>
    </div>
  );
}
