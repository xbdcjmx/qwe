"use client";

import { useCallback, useRef, useState } from "react";

/** 边界限幅clamp。 */
function clamp(value: number): number {
  return Math.min(70, Math.max(30, value));
}

/** UI 组件：渲染splitter处理交互事件界面与交互。 */
export function SplitterHandle({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const finish = useCallback(() => {
    draggingRef.current = false;
    setDragging(false);
  }, []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整左右分栏宽度"
      aria-valuemin={30}
      aria-valuemax={70}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      data-testid="splitter-handle"
      className={`hidden cursor-col-resize touch-none select-none items-stretch justify-center lg:flex ${
        dragging ? "bg-primary/10" : ""
      }`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        draggingRef.current = true;
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        const parent = event.currentTarget.parentElement;
        if (!parent) return;
        const rect = parent.getBoundingClientRect();
        onChange(clamp(((event.clientX - rect.left) / rect.width) * 100));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onChange(clamp(value - 2));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onChange(clamp(value + 2));
        } else if (event.key === "Home") {
          event.preventDefault();
          onChange(30);
        } else if (event.key === "End") {
          event.preventDefault();
          onChange(70);
        }
      }}
    >
      <span aria-hidden className="my-4 w-1 rounded-full bg-stroke-strong" />
    </div>
  );
}