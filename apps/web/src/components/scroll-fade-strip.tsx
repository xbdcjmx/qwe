"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

interface ScrollFadeStripProps {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  testId?: string;
  /** Disable fading & scrolling (e.g. when wrapped into multiple rows) */
  disabled?: boolean;
  /** Right fade width in px */
  fadeRightPx?: number;
  /** Left fade width in px */
  fadeLeftPx?: number;
}

/**
 * 横向滑动胶囊条渐隐遮罩容器：
 * - 基于真实 CSS mask-image（alpha 渐隐），在浅色、深色、液态玻璃与渐变画布上均无硬边色块；
 * - 实时感知左右可滚状态：右侧有隐藏内容时自动显示右侧渐隐提示，滑到尽头自动取消右侧遮罩。
 */
export function ScrollFadeStrip({
  children,
  className,
  innerClassName,
  testId,
  disabled = false,
  fadeRightPx = 36,
  fadeLeftPx = 22,
}: ScrollFadeStripProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el || disabled) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 2) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft < maxScroll - 4);
  }, [disabled]);

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el || disabled) return;

    const raf = window.requestAnimationFrame(updateScrollState);
    const onResize = () => updateScrollState();
    window.addEventListener("resize", onResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateScrollState);
      observer.observe(el);
      Array.from(el.children).forEach((child) => observer?.observe(child));
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [disabled, updateScrollState, children]);

  const maskGradient = (() => {
    if (disabled || (!canScrollLeft && !canScrollRight)) return undefined;
    if (canScrollLeft && canScrollRight) {
      return `linear-gradient(to right, transparent 0px, #000 ${fadeLeftPx}px, #000 calc(100% - ${fadeRightPx}px), transparent 100%)`;
    }
    if (canScrollRight) {
      return `linear-gradient(to right, #000 0%, #000 calc(100% - ${fadeRightPx}px), transparent 100%)`;
    }
    return `linear-gradient(to right, transparent 0px, #000 ${fadeLeftPx}px, #000 100%)`;
  })();

  return (
    <div
      className={cn("relative min-w-0", className)}
      data-fade-left={canScrollLeft ? "true" : "false"}
      data-fade-right={canScrollRight ? "true" : "false"}
    >
      <div
        ref={scrollRef}
        data-testid={testId}
        onScroll={updateScrollState}
        onWheel={(e) => {
          if (
            !disabled &&
            scrollRef.current &&
            Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
            scrollRef.current.scrollWidth > scrollRef.current.clientWidth + 2
          ) {
            scrollRef.current.scrollLeft += e.deltaY;
          }
        }}
        style={
          maskGradient
            ? {
                maskImage: maskGradient,
                WebkitMaskImage: maskGradient,
              }
            : undefined
        }
        className={cn(
          disabled
            ? "flex flex-wrap items-center gap-2 py-0.5"
            : "no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5 pr-4",
          innerClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
