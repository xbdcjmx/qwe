"use client";

import {
  Check,
  Loader2,
  RotateCcw,
  Scan,
  Sparkles,
  Sun,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import {
  DEFAULT_BOARD_CORNERS,
  detectBoardCorners,
  inspectBoardImage,
  processBoardRectifyAndEnhance,
  type BoardEnhanceMode,
  type QuadCorners,
} from "@/lib/board-enhance";
import { cn } from "@/lib/utils";

interface BoardEditorModalProps {
  open: boolean;
  sourceCanvas: HTMLCanvasElement | null;
  initialCorners?: QuadCorners;
  initialMode?: BoardEnhanceMode;
  onClose: () => void;
  onApply: (result: {
    canvas: HTMLCanvasElement;
    blob: Blob;
    corners: QuadCorners;
    mode: BoardEnhanceMode;
    appliedMode: Exclude<BoardEnhanceMode, "auto">;
  }) => void;
}

const ENHANCE_MODES: Array<{ id: BoardEnhanceMode; label: string; desc: string }> = [
  { id: "auto", label: "自动去反光", desc: "智能判断黑白板并去除反光" },
  { id: "whiteboard", label: "白板增强", desc: "去灯管阴影、漂白底色、加深字迹" },
  { id: "blackboard", label: "黑板增强", desc: "去反光发雾、提亮粉笔公式" },
  { id: "original", label: "仅拉平原图", desc: "保持原色，只做四角透视矫正" },
];

const CORNER_LABELS = ["左上", "右上", "右下", "左下"] as const;

/** UI 组件：渲染板书图像editor模态框界面与交互。 */
export function BoardEditorModal({
  open,
  sourceCanvas,
  initialCorners,
  initialMode = "auto",
  onClose,
  onApply,
}: BoardEditorModalProps) {
  const [corners, setCorners] = useState<QuadCorners>(initialCorners ?? DEFAULT_BOARD_CORNERS);
  const [mode, setMode] = useState<BoardEnhanceMode>(initialMode);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"crop" | "result">("crop");
  const [processing, setProcessing] = useState(false);
  const [sourceUrl, setSourceUrl] = useState<string>("");
  const [boardHint, setBoardHint] = useState<string>("");
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !sourceCanvas) return;
    const url = sourceCanvas.toDataURL("image/jpeg", 0.88);
    setSourceUrl(url);
    const stats = inspectBoardImage(sourceCanvas);
    const boardLabel = stats.detectedBoardType === "blackboard" ? "黑板/绿板" : "白板/投影幕";
    const glareLabel = stats.glareRatio > 0.03 ? ` · 检测到约 ${Math.round(stats.glareRatio * 100)}% 反光` : "";
    setBoardHint(`自动识别：${boardLabel}${glareLabel}`);
    setCorners(initialCorners ?? detectBoardCorners(sourceCanvas));
    setMode(initialMode);
    setPreviewMode("crop");
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
  }, [initialCorners, initialMode, open, sourceCanvas]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) return;
    const dialogId = "board-editor-modal";
    pushDialog(dialogId, onClose);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [open, onClose]);

  const updateCornerFromPointer = useCallback((clientX: number, clientY: number, idx: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0.01, Math.min(0.99, (clientX - rect.left) / rect.width));
    const ny = Math.max(0.01, Math.min(0.99, (clientY - rect.top) / rect.height));
    setCorners((prev) => {
      const next: QuadCorners = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
        { ...prev[3] },
      ];
      next[idx] = { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
      return next;
    });
  }, []);

  const handleGeneratePreview = async () => {
    if (!sourceCanvas || processing) return;
    setProcessing(true);
    try {
      const res = await processBoardRectifyAndEnhance({
        sourceCanvas,
        corners,
        mode,
      });
      const nextUrl = URL.createObjectURL(res.blob);
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return nextUrl;
      });
      setPreviewMode("result");
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!sourceCanvas || processing) return;
    setProcessing(true);
    try {
      const res = await processBoardRectifyAndEnhance({
        sourceCanvas,
        corners,
        mode,
      });
      onApply({
        canvas: res.canvas,
        blob: res.blob,
        corners,
        mode,
        appliedMode: res.appliedMode,
      });
      onClose();
    } finally {
      setProcessing(false);
    }
  };

  if (!open || !sourceCanvas || typeof document === "undefined") return null;

  const polygonPoints = corners.map((pt) => `${pt.x * 100},${pt.y * 100}`).join(" ");

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="教室斜拍板书矫正与去反光"
      data-testid="board-editor-modal"
    >
      <div className="flex max-h-[92dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_24px_64px_rgba(15,23,42,0.32)] ring-1 ring-slate-200/90 dark:bg-slate-900 dark:ring-white/15">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-white/10">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Scan className="h-4 w-4 text-primary" />
              <h2 className="truncate text-[14.5px] font-semibold text-fg">板书透视拉平与去反光</h2>
            </div>
            {boardHint ? <p className="mt-0.5 text-[11px] text-fg-subtle">{boardHint}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭板书矫正"
            className="flex h-8 w-8 items-center justify-center rounded-full text-fg-subtle transition hover:bg-slate-100 hover:text-fg dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 视口切换：四角调整 vs 效果预览 */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex shrink-0 rounded-xl bg-slate-100/90 p-0.5 dark:bg-white/5">
              <button
                type="button"
                data-testid="board-tab-crop"
                onClick={() => setPreviewMode("crop")}
                className={cn(
                  "whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition",
                  previewMode === "crop"
                    ? "bg-white text-primary shadow-xs dark:bg-slate-800"
                    : "text-fg-subtle hover:text-fg",
                )}
              >
                四角定位
              </button>
              <button
                type="button"
                data-testid="board-tab-preview"
                onClick={() => void handleGeneratePreview()}
                className={cn(
                  "whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition",
                  previewMode === "result"
                    ? "bg-white text-primary shadow-xs dark:bg-slate-800"
                    : "text-fg-subtle hover:text-fg",
                )}
              >
                效果预览
              </button>
            </div>

            {previewMode === "crop" ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-testid="board-auto-corners"
                  onClick={() => setCorners(detectBoardCorners(sourceCanvas))}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px] font-medium text-fg hover:border-primary/40 dark:border-white/15 dark:bg-slate-800"
                >
                  <Wand2 className="h-3 w-3 shrink-0 text-primary" />
                  自动找角
                </button>
                <button
                  type="button"
                  data-testid="board-reset-corners"
                  onClick={() => setCorners(DEFAULT_BOARD_CORNERS)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px] font-medium text-fg-subtle hover:text-fg dark:border-white/15 dark:bg-slate-800"
                >
                  <RotateCcw className="h-3 w-3 shrink-0" />
                  重置
                </button>
              </div>
            ) : null}
          </div>

          {/* 图像交互画布 */}
          {previewMode === "crop" ? (
            <div className="flex justify-center rounded-2xl bg-slate-950/95 p-2">
              <div
                ref={stageRef}
                data-testid="board-crop-stage"
                className="relative select-none touch-none overflow-hidden rounded-xl"
                style={{ maxHeight: "42dvh" }}
                onPointerMove={(e) => {
                  if (draggingIndex === null) return;
                  updateCornerFromPointer(e.clientX, e.clientY, draggingIndex);
                }}
                onPointerUp={() => setDraggingIndex(null)}
                onPointerCancel={() => setDraggingIndex(null)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sourceUrl}
                  alt="斜拍板书原图"
                  draggable={false}
                  className="block max-h-[40dvh] w-auto max-w-full object-contain"
                />
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  <polygon
                    points={polygonPoints}
                    fill="rgba(37,99,235,0.14)"
                    stroke="#38BDF8"
                    strokeWidth="0.9"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {corners.map((corner, idx) => (
                  <button
                    key={CORNER_LABELS[idx]}
                    type="button"
                    data-testid={`board-corner-${idx}`}
                    aria-label={`拖动调整${CORNER_LABELS[idx]}角点`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDraggingIndex(idx);
                    }}
                    className={cn(
                      "absolute -ml-4 -mt-4 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-primary/90 text-[9px] font-semibold text-white shadow-md transition-transform",
                      draggingIndex === idx && "scale-125 ring-4 ring-sky-400/40",
                    )}
                    style={{
                      left: `${corner.x * 100}%`,
                      top: `${corner.y * 100}%`,
                    }}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex min-h-[200px] items-center justify-center rounded-2xl bg-slate-950/95 p-2">
              {processing ? (
                <div className="flex flex-col items-center gap-2 py-12 text-white/80">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="text-[12px]">正在端侧透视拉平与去反光…</span>
                </div>
              ) : previewUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={previewUrl}
                  alt="拉平去反光预览"
                  data-testid="board-enhanced-preview"
                  className="max-h-[40dvh] w-auto max-w-full rounded-xl object-contain"
                />
              ) : null}
            </div>
          )}

          {/* 黑白板去反光模式选择 */}
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-fg-subtle">
              <Sun className="h-3.5 w-3.5 text-amber-500" />
              黑白板去反光增强模式
            </p>
            <div className="grid grid-cols-2 gap-2" data-testid="board-enhance-modes">
              {ENHANCE_MODES.map((item) => {
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`board-mode-${item.id}`}
                    onClick={() => {
                      setMode(item.id);
                      if (previewMode === "result") {
                        setPreviewMode("crop");
                      }
                    }}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left transition",
                      active
                        ? "border-primary bg-primary/8 text-primary"
                        : "border-slate-200/80 bg-slate-50/70 text-fg hover:border-slate-300 dark:border-white/10 dark:bg-white/5",
                    )}
                  >
                    <p className="text-[12.5px] font-medium">{item.label}</p>
                    <p className="mt-0.5 text-[10.5px] text-fg-subtle">{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 dark:border-white/10">
          <button
            type="button"
            disabled={processing}
            onClick={() => void handleGeneratePreview()}
            data-testid="board-preview-btn"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[12.5px] font-medium text-fg transition hover:border-primary/40 dark:border-white/15 dark:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            预览效果
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={onClose}
              className="rounded-xl px-3 py-2 text-[12.5px] font-medium text-fg-subtle hover:bg-slate-100 dark:hover:bg-white/10"
            >
              取消
            </button>
            <button
              type="button"
              disabled={processing}
              data-testid="board-apply-btn"
              onClick={() => void handleConfirmApply()}
              className="liquid-glass-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium disabled:opacity-50"
            >
              {processing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              应用矫正
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
