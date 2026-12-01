"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Bot,
  Check,
  Cloud,
  CloudOff,
  Copy,
  Eraser,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  PenLine,
  Redo2,
  Save,
  Sigma,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import { ConfirmDialog } from "@/components/ui/dialog";
import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import {
  askRegionQuestion,
  errorMessage,
  typedCall,
  typedCallRaw,
  uploadAgentAttachment,
} from "@/lib/api";
import { accountStorageKey } from "@/lib/auth-session";
import { getDb, type InkStroke } from "@/lib/db";
import { isOnline } from "@/lib/device";
import { PENDING_AGENT_SHARE_KEY } from "@/lib/native-capabilities";
import type { NormalizedBbox, RegionAskOut } from "@/lib/types";
import { cn, formatClock } from "@/lib/utils";

export interface StylusBackdropOption {
  id: string;
  label: string;
  imageUrl: string;
}

interface StylusCanvasProps {
  sessionId: string;
  blockId: string;
  className?: string;
  /** 可选默认底图（例如板书/PPT 照片 URL） */
  backgroundImageUrl?: string | null;
  /** 关联的板书/PPT snapshotId */
  snapshotId?: string | null;
  /** 供用户在白纸与本课板书/PPT 照片间自由切换的底图选项 */
  backdropOptions?: StylusBackdropOption[];
  /** 来自跨端 WebSocket 的刷新信号 */
  remoteSyncVersion?: number;
  /** 转公式写入笔记后刷新课堂 */
  onNoteCreated?: () => void;
  /** 作为独立图上批注弹层打开时的关闭回调 */
  onClose?: () => void;
  /** 初始默认展开更大画布 */
  defaultExpanded?: boolean;
}

interface CloudAnnotationResponse {
  id: string;
  sessionId: string;
  targetId: string;
  snapshotId?: string | null;
  strokes: InkStroke[];
  canvasWidth: number;
  canvasHeight: number;
  updatedAt?: string | null;
}

interface SnapshotParseResponse {
  snapshot?: {
    id?: string;
    parsedMarkdown?: string;
    latexBlocks?: string[];
  };
}

const DEFAULT_INLINE_HEIGHT = 240;
const PHOTO_INLINE_HEIGHT = 340;
const WIDTH_MIN = 0.5;
const WIDTH_MAX = 3.5;
const FALLBACK_WIDTH = 2;

const PEN_COLORS = [
  { hex: "#1B1A17", label: "墨黑" },
  { hex: "#DC2626", label: "批注红" },
  { hex: "#2563EB", label: "重点蓝" },
  { hex: "#059669", label: "推导绿" },
  { hex: "#7C3AED", label: "紫笔" },
];

const HIGHLIGHTER_COLORS = [
  { hex: "#FACC15", label: "荧光黄" },
  { hex: "#38BDF8", label: "荧光蓝" },
  { hex: "#4ADE80", label: "荧光绿" },
  { hex: "#F472B6", label: "荧光粉" },
];

const SIZE_PRESETS = [
  { id: "thin", label: "细", scale: 0.72 },
  { id: "normal", label: "中", scale: 1 },
  { id: "bold", label: "粗", scale: 1.65 },
] as const;

/**
 * 笔压 → 线宽映射（兼容 phase4 压感契约）：
 * - mouse / 无压感设备：固定 2px * scale；
 * - pen / touch：0.5–3.5px 映射，压感越强笔画越粗；
 * - 荧光笔：加宽半透明高亮笔触。
 */
function widthFor(
  pointerType: string,
  pressure: number,
  tool: "pen" | "highlighter" | "eraser",
  sizeScale: number,
): number {
  if (tool === "highlighter") {
    return 14 * sizeScale;
  }
  if (tool === "eraser") {
    return 18 * sizeScale;
  }
  if (pointerType === "mouse") return FALLBACK_WIDTH * sizeScale;
  if (!Number.isFinite(pressure) || pressure <= 0) return FALLBACK_WIDTH * sizeScale;
  const normalized = Math.min(1, pressure);
  return (WIDTH_MIN + (WIDTH_MAX - WIDTH_MIN) * normalized) * sizeScale;
}

/** 读取pressure。 */
function readPressure(event: React.PointerEvent<HTMLCanvasElement>, pointerType: string): number {
  if (pointerType === "mouse") return 0.5;
  const value = Number(event.pressure);
  return Number.isFinite(value) && value > 0 ? value : 0.5;
}

/** 处理hit测试连通性stroke。 */
function hitTestStroke(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const r2 = radius * radius;
  for (const pt of stroke.points) {
    const dx = pt.x - x;
    const dy = pt.y - y;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

/** 渲染strokescontext。 */
function renderStrokesOnContext(
  context: CanvasRenderingContext2D,
  strokes: InkStroke[],
  scaleX = 1,
  scaleY = 1,
) {
  const widthScale = (scaleX + scaleY) / 2;
  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length < 1) continue;
    const isHighlighter = stroke.tool === "highlighter";
    context.save();
    context.globalAlpha = stroke.opacity ?? (isHighlighter ? 0.34 : 1);
    context.globalCompositeOperation = isHighlighter ? "multiply" : "source-over";
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = Math.max(0.5, stroke.width * widthScale);
    context.lineCap = "round";
    context.lineJoin = "round";

    if (stroke.points.length === 1) {
      context.beginPath();
      context.arc(
        stroke.points[0].x * scaleX,
        stroke.points[0].y * scaleY,
        Math.max(0.75, (stroke.width * widthScale) / 2),
        0,
        Math.PI * 2,
      );
      context.fill();
      context.restore();
      continue;
    }

    context.beginPath();
    context.moveTo(stroke.points[0].x * scaleX, stroke.points[0].y * scaleY);
    for (let i = 1; i < stroke.points.length; i += 1) {
      context.lineTo(stroke.points[i].x * scaleX, stroke.points[i].y * scaleY);
    }
    context.stroke();
    context.restore();
  }
}

/** UI 组件：渲染手写批注手写画板界面与交互。 */
export function StylusCanvas({
  sessionId,
  blockId,
  className,
  backgroundImageUrl,
  snapshotId,
  backdropOptions = [],
  remoteSyncVersion = 0,
  onNoteCreated,
  onClose,
  defaultExpanded = false,
}: StylusCanvasProps) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const strokesRef = useRef<InkStroke[]>([]);
  const redoStackRef = useRef<InkStroke[]>([]);
  const drawingRef = useRef(false);
  const currentRef = useRef<InkStroke | null>(null);
  const frameRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const logicalWidthRef = useRef(0);
  const logicalHeightRef = useRef(0);

  const [tool, setTool] = useState<"pen" | "highlighter" | "eraser">("pen");
  const [penColor, setPenColor] = useState("#1B1A17");
  const [highlighterColor, setHighlighterColor] = useState("#FACC15");
  const [sizeScale, setSizeScale] = useState<number>(1);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [selectedBackdropId, setSelectedBackdropId] = useState<string>(snapshotId || "");
  const [backdropMenuOpen, setBackdropMenuOpen] = useState(false);
  const [bgLoadedUrl, setBgLoadedUrl] = useState<string | null>(null);
  const [bgAspect, setBgAspect] = useState<number | null>(null);

  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<"idle" | "syncing" | "synced" | "local_only">("idle");
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [pendingNavHref, setPendingNavHref] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [strokeSummary, setStrokeSummary] = useState("[]");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // 转公式 & 圈画语境问 AI 闭环状态
  const [convertingFormula, setConvertingFormula] = useState(false);
  const [formulaResult, setFormulaResult] = useState<{ markdown: string; formulas: string[] } | null>(null);
  const [savingFormulaNote, setSavingFormulaNote] = useState(false);
  const [copiedFormula, setCopiedFormula] = useState(false);
  const [askingAi, setAskingAi] = useState(false);
  const [jumpingToAgent, setJumpingToAgent] = useState(false);
  const [regionQuestion, setRegionQuestion] = useState("");
  const [regionResult, setRegionResult] = useState<RegionAskOut | null>(null);
  const [savingRegionNote, setSavingRegionNote] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const recordId = `${sessionId}:${blockId}`;

  const activeBackdropUrl = useMemo(() => {
    if (selectedBackdropId) {
      const matched = backdropOptions.find((item) => item.id === selectedBackdropId);
      if (matched) return matched.imageUrl;
      if (snapshotId && selectedBackdropId === snapshotId && backgroundImageUrl) {
        return backgroundImageUrl;
      }
    }
    if (!selectedBackdropId && backgroundImageUrl && backdropOptions.length === 0) {
      return backgroundImageUrl;
    }
    return null;
  }, [backdropOptions, backgroundImageUrl, selectedBackdropId, snapshotId]);

  const canvasHeight = useMemo(() => {
    if (expanded) {
      return typeof window !== "undefined" ? Math.max(360, Math.min(620, Math.round(window.innerHeight * 0.62))) : 480;
    }
    if (activeBackdropUrl && bgAspect) {
      return Math.max(240, Math.min(400, Math.round(PHOTO_INLINE_HEIGHT)));
    }
    return activeBackdropUrl ? PHOTO_INLINE_HEIGHT : DEFAULT_INLINE_HEIGHT;
  }, [activeBackdropUrl, bgAspect, expanded]);

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  }, []);

  const syncSummary = useCallback(() => {
    setCanUndo(strokesRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
    setStrokeSummary(
      JSON.stringify(
        strokesRef.current.map((stroke) => ({
          width: stroke.width,
          color: stroke.color,
          tool: stroke.tool ?? "pen",
          points: stroke.points.length,
          pressures: stroke.points.map((point) => point.pressure ?? 1),
        })),
      ),
    );
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ratio = window.devicePixelRatio || 1;
    const cssW = canvas.width / ratio;
    const cssH = canvas.height / ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, cssW, cssH);

    // 底图：有板书/PPT 照片时等比居中渲染，否则使用干净白纸
    const img = bgImgRef.current;
    if (img && bgLoadedUrl && img.complete && img.naturalWidth > 0) {
      context.fillStyle = "#F8FAFC";
      context.fillRect(0, 0, cssW, cssH);
      const imgRatio = img.naturalWidth / img.naturalHeight;
      const boxRatio = cssW / Math.max(1, cssH);
      let drawW = cssW;
      let drawH = cssH;
      let dx = 0;
      let dy = 0;
      if (imgRatio > boxRatio) {
        drawH = cssW / imgRatio;
        dy = (cssH - drawH) / 2;
      } else {
        drawW = cssH * imgRatio;
        dx = (cssW - drawW) / 2;
      }
      context.drawImage(img, dx, dy, drawW, drawH);
    } else {
      context.fillStyle = "#FFFFFF";
      context.fillRect(0, 0, cssW, cssH);
    }

    const allStrokes = currentRef.current
      ? [...strokesRef.current, currentRef.current]
      : strokesRef.current;
    renderStrokesOnContext(context, allStrokes, 1, 1);
  }, [bgLoadedUrl]);

  // 加载板书/PPT 底图
  useEffect(() => {
    if (!activeBackdropUrl) {
      bgImgRef.current = null;
      setBgLoadedUrl(null);
      setBgAspect(null);
      redraw();
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      bgImgRef.current = img;
      setBgLoadedUrl(activeBackdropUrl);
      if (img.naturalHeight > 0) {
        setBgAspect(img.naturalWidth / img.naturalHeight);
      }
      redraw();
    };
    img.onerror = () => {
      if (cancelled) return;
      // 跨域受限时尝试不带 crossOrigin 仅渲染预览
      const fallbackImg = new Image();
      fallbackImg.onload = () => {
        if (cancelled) return;
        bgImgRef.current = fallbackImg;
        setBgLoadedUrl(activeBackdropUrl);
        redraw();
      };
      fallbackImg.src = activeBackdropUrl;
    };
    img.src = activeBackdropUrl;
    return () => {
      cancelled = true;
    };
  }, [activeBackdropUrl, redraw]);

  const scheduleRedraw = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      redraw();
    });
  }, [redraw]);

  // 从本地 IndexedDB + 云端同步加载批注（取最新时间戳）
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let localUpdated = 0;
      let localStrokes: InkStroke[] = [];
      let localSnapshotId: string | null = null;
      try {
        const record = await getDb().annotations.get(recordId);
        if (!cancelled && record) {
          localStrokes = record.strokes ?? [];
          localUpdated = record.updatedAt ?? 0;
          localSnapshotId = record.snapshotId ?? null;
          strokesRef.current = localStrokes;
          redoStackRef.current = [];
          setSavedAt(localUpdated || null);
          if (localSnapshotId && !snapshotId) setSelectedBackdropId(localSnapshotId);
          setCloudSyncState(record.syncedAt && record.syncedAt >= localUpdated ? "synced" : "local_only");
        }
      } catch {
        /* indexedDB unavailable */
      }

      if (!cancelled) {
        setLoaded(true);
        redraw();
        syncSummary();
      }

      // 联网拉取云端最新版本，实现跨端（手机/平板/电脑）同步
      if (!cancelled && isOnline()) {
        try {
          const remote = await typedCall<CloudAnnotationResponse>(
            `/sessions/${encodeURIComponent(sessionId)}/annotations/${encodeURIComponent(blockId)}`,
          );
          if (cancelled || dirtyRef.current) return;
          const remoteUpdated = remote.updatedAt ? Date.parse(remote.updatedAt) : 0;
          if (remoteUpdated > localUpdated && Array.isArray(remote.strokes)) {
            const cw = logicalWidthRef.current || 600;
            const ch = logicalHeightRef.current || canvasHeight;
            const scaleX = remote.canvasWidth > 0 ? cw / remote.canvasWidth : 1;
            const scaleY = remote.canvasHeight > 0 ? ch / remote.canvasHeight : 1;
            const adapted = remote.strokes.map((s) => ({
              ...s,
              points: (s.points || []).map((p) => ({
                ...p,
                x: p.x * scaleX,
                y: p.y * scaleY,
              })),
            }));
            strokesRef.current = adapted;
            redoStackRef.current = [];
            setSavedAt(remoteUpdated);
            if (remote.snapshotId && !snapshotId) setSelectedBackdropId(remote.snapshotId);
            setCloudSyncState("synced");
            await getDb()
              .annotations.put({
                id: recordId,
                sessionId,
                blockId,
                snapshotId: remote.snapshotId ?? snapshotId ?? null,
                strokes: adapted,
                canvasWidth: Math.round(cw),
                canvasHeight: Math.round(ch),
                updatedAt: remoteUpdated,
                syncedAt: remoteUpdated,
              })
              .catch(() => null);
            redraw();
            syncSummary();
          } else if (localUpdated > remoteUpdated && localStrokes.length > 0) {
            // 本地有更新但尚未推到云端：静默补传实现断网恢复跨端同步
            await typedCall(
              `/sessions/${encodeURIComponent(sessionId)}/annotations/${encodeURIComponent(blockId)}`,
              {
                method: "PUT",
                body: JSON.stringify({
                  snapshotId: localSnapshotId ?? snapshotId ?? null,
                  strokes: localStrokes,
                  canvasWidth: Math.round(logicalWidthRef.current || 600),
                  canvasHeight: Math.round(logicalHeightRef.current || canvasHeight),
                }),
              },
            );
            if (!cancelled) setCloudSyncState("synced");
          }
        } catch {
          /* 离线或接口不可用时静默保留本机批注 */
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [blockId, canvasHeight, recordId, redraw, remoteSyncVersion, sessionId, snapshotId, syncSummary]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 600;
      const height = canvasHeight;
      const previousWidth = logicalWidthRef.current;
      const previousHeight = logicalHeightRef.current;
      if (
        previousWidth > 0 &&
        previousHeight > 0 &&
        (Math.abs(width - previousWidth) > 1 || Math.abs(height - previousHeight) > 1)
      ) {
        // 等比居中缩放笔画，避免横竖屏或全屏切换时手写圆形与公式被拉扁变形
        const uniformScale = Math.min(width / previousWidth, height / previousHeight);
        const offsetX = (width - previousWidth * uniformScale) / 2;
        const offsetY = (height - previousHeight * uniformScale) / 2;
        const rescaleUniform = (stroke: InkStroke) => {
          for (const point of stroke.points) {
            point.x = point.x * uniformScale + offsetX;
            point.y = point.y * uniformScale + offsetY;
          }
        };
        strokesRef.current.forEach(rescaleUniform);
        if (currentRef.current) rescaleUniform(currentRef.current);
      }
      logicalWidthRef.current = width;
      logicalHeightRef.current = height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      redraw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvasHeight, loaded, redraw]);

  const undo = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    const popped = strokesRef.current.pop();
    if (popped) redoStackRef.current.push(popped);
    markDirty(true);
    redraw();
    syncSummary();
  }, [markDirty, redraw, syncSummary]);

  const redo = useCallback(() => {
    if (redoStackRef.current.length === 0) return;
    const restored = redoStackRef.current.pop();
    if (restored) strokesRef.current.push(restored);
    markDirty(true);
    redraw();
    syncSummary();
  }, [markDirty, redraw, syncSummary]);

  // 键盘快捷键 Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === "z") {
        if (event.shiftKey) {
          if (redoStackRef.current.length > 0) {
            event.preventDefault();
            redo();
          }
        } else if (strokesRef.current.length > 0) {
          event.preventDefault();
          undo();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  // 全屏批注态接入系统返回栈与 Escape 快捷键
  useEffect(() => {
    if (!expanded) return;
    const dialogId = `stylus-fullscreen-${blockId}`;
    const closeExpanded = () => setExpanded(false);
    pushDialog(dialogId, closeExpanded);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeExpanded();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [blockId, expanded]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "手写批注尚未保存";
      return event.returnValue;
    };
    const onNavigate = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (!href || href.startsWith("#") || anchor.getAttribute("target") === "_blank") return;
      event.preventDefault();
      event.stopPropagation();
      setPendingNavHref(href);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onNavigate, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onNavigate, true);
    };
  }, [dirty]);

  const pointFrom = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const eraseAt = (x: number, y: number) => {
    const before = strokesRef.current.length;
    const radius = 14 * sizeScale;
    const remaining: InkStroke[] = [];
    for (const stroke of strokesRef.current) {
      if (hitTestStroke(stroke, x, y, radius)) {
        redoStackRef.current.push(stroke);
      } else {
        remaining.push(stroke);
      }
    }
    if (remaining.length !== before) {
      strokesRef.current = remaining;
      markDirty(true);
      syncSummary();
      scheduleRedraw();
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingRef.current && activePointerIdRef.current !== null) {
      return;
    }
    activePointerIdRef.current = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore synthetic events */
    }
    const pt = pointFrom(event);
    if (tool === "eraser") {
      drawingRef.current = true;
      eraseAt(pt.x, pt.y);
      return;
    }
    const pointerType = event.pointerType || "mouse";
    const pressure = readPressure(event, pointerType);
    const activeColor = tool === "highlighter" ? highlighterColor : penColor;
    drawingRef.current = true;
    redoStackRef.current = [];
    currentRef.current = {
      points: [{ ...pt, pressure }],
      color: activeColor,
      width: widthFor(pointerType, pressure, tool, sizeScale),
      tool,
      opacity: tool === "highlighter" ? 0.34 : 1,
    };
    markDirty(true);
    redraw();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId !== activePointerIdRef.current) return;
    if (!drawingRef.current) return;
    const pt = pointFrom(event);
    if (tool === "eraser") {
      eraseAt(pt.x, pt.y);
      return;
    }
    if (!currentRef.current) return;
    const pointerType = event.pointerType || "mouse";
    const pressure = readPressure(event, pointerType);
    currentRef.current.points.push({ ...pt, pressure });
    scheduleRedraw();
  };

  const finishStroke = (event?: React.PointerEvent<HTMLCanvasElement>) => {
    if (event && event.pointerId !== activePointerIdRef.current) return;
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (tool !== "eraser" && currentRef.current && currentRef.current.points.length > 0) {
      if (event) {
        const last = currentRef.current.points[currentRef.current.points.length - 1];
        const point = pointFrom(event);
        const pressure = readPressure(event, event.pointerType || "mouse");
        if (Math.hypot(point.x - last.x, point.y - last.y) > 0.5) {
          currentRef.current.points.push({ ...point, pressure });
        }
      }
      strokesRef.current.push(currentRef.current);
      syncSummary();
    }
    currentRef.current = null;
    drawingRef.current = false;
    activePointerIdRef.current = null;
    redraw();
  };

  const save = async () => {
    setSaveError(null);
    const now = Date.now();
    const cw = Math.round(logicalWidthRef.current || 600);
    const ch = Math.round(logicalHeightRef.current || canvasHeight);
    const chosenSnapshotId = selectedBackdropId || snapshotId || null;

    try {
      await getDb().annotations.put({
        id: recordId,
        sessionId,
        blockId,
        snapshotId: chosenSnapshotId,
        strokes: strokesRef.current,
        canvasWidth: cw,
        canvasHeight: ch,
        updatedAt: now,
        syncedAt: null,
      });
      setSavedAt(now);
      markDirty(false);
      syncSummary();
    } catch (error) {
      setSaveError(`未保存：${error instanceof Error ? error.message : "本地存储不可用"}`);
      markDirty(true);
      return;
    }

    if (!isOnline()) {
      setCloudSyncState("local_only");
      setActionNotice("已存本机，恢复网络后将自动跨端同步。");
      return;
    }

    setCloudSyncState("syncing");
    try {
      await typedCall(
        `/sessions/${encodeURIComponent(sessionId)}/annotations/${encodeURIComponent(blockId)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            snapshotId: chosenSnapshotId,
            strokes: strokesRef.current,
            canvasWidth: cw,
            canvasHeight: ch,
          }),
        },
      );
      const syncedNow = Date.now();
      await getDb()
        .annotations.put({
          id: recordId,
          sessionId,
          blockId,
          snapshotId: chosenSnapshotId,
          strokes: strokesRef.current,
          canvasWidth: cw,
          canvasHeight: ch,
          updatedAt: now,
          syncedAt: syncedNow,
        })
        .catch(() => null);
      setCloudSyncState("synced");
      setActionNotice("手写批注已同步至云端，平板/手机/电脑实时可见。");
    } catch {
      setCloudSyncState("local_only");
      setActionNotice("已保存在本机（云端暂不可达，联网后将自动同步）。");
    }
  };

  const clear = async () => {
    strokesRef.current = [];
    redoStackRef.current = [];
    redraw();
    syncSummary();
    try {
      await getDb().annotations.delete(recordId);
      setSavedAt(null);
      setSaveError(null);
      markDirty(false);
      if (isOnline()) {
        await typedCall(
          `/sessions/${encodeURIComponent(sessionId)}/annotations/${encodeURIComponent(blockId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      }
      setCloudSyncState("idle");
      setFormulaResult(null);
    } catch (error) {
      setSaveError(`未保存：${error instanceof Error ? error.message : "本地存储不可用"}`);
      markDirty(true);
    }
  };

  /** 将「板书/PPT 底图 + 全部手写圈画」合成为高清 PNG Blob */
  const exportCompositeBlob = async (): Promise<Blob> => {
    const cssW = Math.max(320, logicalWidthRef.current || 600);
    const cssH = Math.max(180, logicalHeightRef.current || canvasHeight);
    const scale = 2;
    const out = document.createElement("canvas");
    out.width = Math.round(cssW * scale);
    out.height = Math.round(cssH * scale);
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error("画布导出初始化失败");

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, out.width, out.height);

    const img = bgImgRef.current;
    if (img && bgLoadedUrl && img.complete && img.naturalWidth > 0) {
      try {
        const imgRatio = img.naturalWidth / img.naturalHeight;
        const boxRatio = out.width / Math.max(1, out.height);
        let drawW = out.width;
        let drawH = out.height;
        let dx = 0;
        let dy = 0;
        if (imgRatio > boxRatio) {
          drawH = out.width / imgRatio;
          dy = (out.height - drawH) / 2;
        } else {
          drawW = out.height * imgRatio;
          dx = (out.width - drawW) / 2;
        }
        ctx.drawImage(img, dx, dy, drawW, drawH);
      } catch {
        /* 若底图受跨域污染则仅导出纯白背景手写圈画 */
      }
    }

    renderStrokesOnContext(ctx, strokesRef.current, scale, scale);

    return new Promise<Blob>((resolve, reject) => {
      try {
        out.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("手写图像编码失败"))),
          "image/png",
        );
      } catch {
        // 跨域底图污染 canvas 时降级为纯手写笔画导出
        const clean = document.createElement("canvas");
        clean.width = out.width;
        clean.height = out.height;
        const cctx = clean.getContext("2d");
        if (!cctx) {
          reject(new Error("画布导出失败"));
          return;
        }
        cctx.fillStyle = "#FFFFFF";
        cctx.fillRect(0, 0, clean.width, clean.height);
        renderStrokesOnContext(cctx, strokesRef.current, scale, scale);
        clean.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("手写图像编码失败"))),
          "image/png",
        );
      }
    });
  };

  /** 手写圈画一键转公式（调用后端 handwriting 解析） */
  const handleConvertToFormula = async () => {
    if (convertingFormula) return;
    if (strokesRef.current.length === 0 && !activeBackdropUrl) {
      setActionNotice("请先书写公式或圈画内容后再识别。");
      return;
    }
    setConvertingFormula(true);
    setSaveError(null);
    setActionNotice(null);
    try {
      const blob = await exportCompositeBlob();
      const form = new FormData();
      form.append("image", blob, "handwriting-annotation.png");
      form.append("source_type", "handwriting");
      form.append("captured_at_ms", "0");
      const res = await typedCallRaw<SnapshotParseResponse>(
        `/sessions/${encodeURIComponent(sessionId)}/snapshot`,
        { method: "POST", body: form },
      );
      const md = res.data?.snapshot?.parsedMarkdown?.trim() || "";
      const formulas = res.data?.snapshot?.latexBlocks ?? [];
      setFormulaResult({
        markdown:
          md ||
          (formulas.length > 0
            ? formulas.map((f) => `$$${f}$$`).join("\n\n")
            : "已上传手写图像，但未识别到清晰公式，可放大书写后重试。"),
        formulas,
      });
      setActionNotice("手写公式识别完成，可一键复制或写入本课笔记。");
    } catch (caught) {
      setSaveError(`转公式失败：${errorMessage(caught).message}`);
    } finally {
      setConvertingFormula(false);
    }
  };

  const handleSaveFormulaToNotes = async () => {
    if (!formulaResult || savingFormulaNote) return;
    setSavingFormulaNote(true);
    try {
      await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/quick-note`, {
        method: "POST",
        body: JSON.stringify({
          title: "手写公式识别",
          text: formulaResult.markdown,
          atMs: 0,
        }),
      });
      setActionNotice("已将识别的公式写入本课笔记！");
      onNoteCreated?.();
    } catch (caught) {
      setSaveError(`写入笔记失败：${errorMessage(caught).message}`);
    } finally {
      setSavingFormulaNote(false);
    }
  };

  /** 计算手写笔画在画布中的归一化包围盒（用于 /sessions/{id}/region-ask 精准定位圈画区域） */
  const computeStrokeNormalizedBbox = (): NormalizedBbox => {
    const cw = Math.max(1, logicalWidthRef.current || 600);
    const ch = Math.max(1, logicalHeightRef.current || canvasHeight);
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const stroke of strokesRef.current) {
      for (const pt of stroke.points || []) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      return { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
    }
    const padX = 0.04;
    const padY = 0.04;
    const x0 = Math.max(0, Math.min(0.92, minX / cw - padX));
    const y0 = Math.max(0, Math.min(0.92, minY / ch - padY));
    const x1 = Math.max(x0 + 0.06, Math.min(1, maxX / cw + padX));
    const y1 = Math.max(y0 + 0.06, Math.min(1, maxY / ch + padY));
    return {
      x: Number(x0.toFixed(4)),
      y: Number(y0.toFixed(4)),
      width: Number(Math.min(1 - x0, x1 - x0).toFixed(4)),
      height: Number(Math.min(1 - y0, y1 - y0).toFixed(4)),
    };
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const str = typeof reader.result === "string" ? reader.result : "";
        const idx = str.indexOf(",");
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(new Error("图像编码失败"));
      reader.readAsDataURL(blob);
    });

  /** 手写圈画一键语境问 AI：直连后端 /sessions/{id}/region-ask（结合当堂音频时间窗口与公式推导） */
  const handleAskAiWithAnnotation = async () => {
    if (askingAi) return;
    if (strokesRef.current.length === 0 && !activeBackdropUrl) {
      setActionNotice("请先圈画或书写内容后再发给 AI 助教。");
      return;
    }
    setAskingAi(true);
    setSaveError(null);
    setActionNotice(null);
    try {
      if (dirtyRef.current) {
        await save();
      }
      const blob = await exportCompositeBlob();
      const base64 = await blobToBase64(blob);
      let targetSnapshotId = selectedBackdropId || snapshotId || "";
      if (!targetSnapshotId) {
        const form = new FormData();
        form.append("image", blob, "stylus-region.png");
        form.append("source_type", "handwriting");
        form.append("captured_at_ms", "0");
        const uploadedSnap = await typedCallRaw<SnapshotParseResponse>(
          `/sessions/${encodeURIComponent(sessionId)}/snapshot`,
          { method: "POST", body: form },
        );
        targetSnapshotId = uploadedSnap.data?.snapshot?.id || "";
      }
      if (!targetSnapshotId) {
        throw new Error("未能生成批注快照，请稍后重试。");
      }
      const bbox = computeStrokeNormalizedBbox();
      const question =
        regionQuestion.trim() ||
        (activeBackdropUrl
          ? "请结合本堂课该时刻的老师讲解音频，逐步推导并解释我圈画标注的公式与核心步骤。"
          : "请识别我的手写公式与推导过程，结合本堂课语境检查思路并给出清晰解答。");
      const res = await askRegionQuestion(sessionId, {
        snapshotId: targetSnapshotId,
        bbox,
        question,
        handwritingImageBase64: base64,
        mimeType: "image/png",
        saveAsNote: false,
      });
      setRegionResult(res);
      setActionNotice(
        res.audioStartMs != null
          ? `已结合当堂音频（${formatClock(res.audioStartMs)}）完成圈画语境解析。`
          : "已完成手写圈画语境解析，可写入本课笔记或继续追问。",
      );
    } catch (caught) {
      setSaveError(`圈画语境问答失败：${errorMessage(caught).message}`);
    } finally {
      setAskingAi(false);
    }
  };

  const handleSaveRegionResultToNotes = async () => {
    if (!regionResult || savingRegionNote) return;
    setSavingRegionNote(true);
    try {
      await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/quick-note`, {
        method: "POST",
        body: JSON.stringify({
          title: "手写圈画 AI 语境解析",
          text: regionResult.answerMd,
          atMs: regionResult.audioStartMs ?? 0,
        }),
      });
      setActionNotice("已将圈画解析写入本课笔记！");
      onNoteCreated?.();
    } catch (caught) {
      setSaveError(`写入笔记失败：${errorMessage(caught).message}`);
    } finally {
      setSavingRegionNote(false);
    }
  };

  /** 二级入口：携带合成批注图跳转通用 AI 助教做多轮深度追问 */
  const handleContinueInAgent = async () => {
    if (jumpingToAgent) return;
    setJumpingToAgent(true);
    setSaveError(null);
    try {
      const blob = await exportCompositeBlob();
      const file = new File([blob], "stylus-annotation.png", { type: "image/png" });
      const uploaded = await uploadAgentAttachment(file);
      const prompt =
        regionQuestion.trim() ||
        (activeBackdropUrl
          ? "我在板书/课件上用手写笔圈画标注了重点和疑问，请结合画面中的公式与圈画区域，逐步推导并解答。"
          : "这是我的手写草稿与公式推导，请帮我识别内容、检查推导步骤是否有误并给出详细解答。");
      try {
        sessionStorage.setItem(
          accountStorageKey(PENDING_AGENT_SHARE_KEY),
          JSON.stringify({
            attachments: [uploaded],
            prompt,
            createdAt: Date.now(),
          }),
        );
      } catch {
        /* ignore quota */
      }
      router.push("/agent");
    } catch (caught) {
      setSaveError(`跳转 AI 助教失败：${errorMessage(caught).message}`);
    } finally {
      setJumpingToAgent(false);
    }
  };

  const activePalette = tool === "highlighter" ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = tool === "highlighter" ? highlighterColor : penColor;

  const containerClass = expanded
    ? "fixed inset-2 z-[140] flex flex-col overflow-hidden rounded-[22px] border border-slate-200 bg-white p-3.5 shadow-[0_24px_70px_rgba(15,23,42,0.34)] dark:border-white/15 dark:bg-slate-900 sm:inset-6 sm:p-4"
    : cn("rounded-xl border border-stroke bg-surface p-3", className);

  const editorBody = (
    <>
      {expanded ? (
        <div
          aria-hidden
          className="fixed inset-0 z-[135] bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setExpanded(false)}
        />
      ) : null}

      <div
        className={containerClass}
        data-testid="stylus-canvas"
        data-dirty={dirty ? "true" : "false"}
        data-cloud-sync={cloudSyncState}
      >
        {/* 顶栏：标题 + 同步状态 + 展开/关闭 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-fg-muted">
              <PenLine className="h-3.5 w-3.5 text-primary" />
              {activeBackdropUrl ? "图上手写批注" : "手写批注"} · 支持压感与跨端同步
            </span>
            {cloudSyncState === "synced" ? (
              <span
                data-testid="stylus-sync-badge"
                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700"
              >
                <Cloud className="h-3 w-3" />
                已同步云端
              </span>
            ) : cloudSyncState === "local_only" ? (
              <span
                data-testid="stylus-sync-badge"
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700"
              >
                <CloudOff className="h-3 w-3" />
                仅存本机
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={cn("font-mono text-[10px]", dirty ? "text-danger" : "text-fg-subtle")}
              data-testid="stylus-status"
            >
              {dirty ? "未保存" : savedAt ? new Date(savedAt).toLocaleTimeString("zh-CN") : "未保存"}
            </span>
            <button
              type="button"
              data-testid="stylus-expand-toggle"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "退出全屏批注" : "全屏批注"}
              className="rounded-lg p-1 text-fg-muted transition hover:bg-surface-muted hover:text-fg"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
            {onClose ? (
              <button
                type="button"
                onClick={() => {
                  if (dirty) {
                    setConfirmCloseOpen(true);
                  } else {
                    onClose();
                  }
                }}
                aria-label="关闭批注画板"
                className="rounded-lg p-1 text-fg-muted transition hover:bg-surface-muted hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        {/* 绘图工具栏：钢笔 / 荧光笔 / 橡皮 / 多笔色 / 线宽 / 撤销重做 / 叠加板书底图 */}
        <div
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stroke/70 bg-surface-muted/45 px-2 py-1.5"
          data-testid="stylus-toolbar"
        >
          <div className="flex flex-wrap items-center gap-1">
            {/* 工具切换 */}
            <button
              type="button"
              data-testid="stylus-tool-pen"
              onClick={() => setTool("pen")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                tool === "pen" ? "bg-white text-primary shadow-xs" : "text-fg-subtle hover:text-fg",
              )}
            >
              <PenLine className="h-3.5 w-3.5" />
              钢笔
            </button>
            <button
              type="button"
              data-testid="stylus-tool-highlighter"
              onClick={() => setTool("highlighter")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                tool === "highlighter" ? "bg-white text-amber-600 shadow-xs" : "text-fg-subtle hover:text-fg",
              )}
            >
              <Highlighter className="h-3.5 w-3.5" />
              荧光笔
            </button>
            <button
              type="button"
              data-testid="stylus-tool-eraser"
              onClick={() => setTool("eraser")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                tool === "eraser" ? "bg-white text-rose-600 shadow-xs" : "text-fg-subtle hover:text-fg",
              )}
            >
              <Eraser className="h-3.5 w-3.5" />
              橡皮
            </button>

            <span className="mx-0.5 h-4 w-px bg-stroke/80" />

            {/* 多笔色圆点 */}
            {tool !== "eraser" ? (
              <div className="flex items-center gap-1" data-testid="stylus-color-palette">
                {activePalette.map((item) => {
                  const selected = activeColor === item.hex;
                  return (
                    <button
                      key={item.hex}
                      type="button"
                      data-testid={`stylus-color-${item.hex.slice(1).toLowerCase()}`}
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => {
                        if (tool === "highlighter") setHighlighterColor(item.hex);
                        else setPenColor(item.hex);
                      }}
                      className={cn(
                        "h-5 w-5 rounded-full border transition-transform",
                        selected ? "scale-110 border-slate-900 ring-2 ring-primary/40" : "border-slate-300 hover:scale-105",
                      )}
                      style={{ backgroundColor: item.hex }}
                    />
                  );
                })}
              </div>
            ) : null}

            <span className="mx-0.5 h-4 w-px bg-stroke/80" />

            {/* 粗细 */}
            <div className="inline-flex items-center gap-0.5">
              {SIZE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSizeScale(preset.scale)}
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition",
                    sizeScale === preset.scale ? "bg-white text-primary shadow-xs" : "text-fg-subtle hover:text-fg",
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1">
            {/* 叠加板书 / PPT 照片底图选择器 */}
            {backdropOptions.length > 0 ? (
              <div className="relative">
                <button
                  type="button"
                  data-testid="stylus-backdrop-btn"
                  onClick={() => setBackdropMenuOpen((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                    activeBackdropUrl ? "bg-primary/10 text-primary" : "text-fg-subtle hover:bg-white hover:text-fg",
                  )}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  {activeBackdropUrl ? "已叠图" : "叠板书/PPT"}
                </button>
                {backdropMenuOpen ? (
                  <div className="absolute right-0 top-full z-30 mt-1 w-48 space-y-0.5 rounded-2xl bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.16)] ring-1 ring-slate-200/90 dark:bg-slate-900 dark:ring-white/15">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBackdropId("");
                        setBackdropMenuOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[11.5px]",
                        !selectedBackdropId ? "bg-primary/10 font-medium text-primary" : "text-fg hover:bg-slate-100",
                      )}
                    >
                      <span>纯白草稿纸</span>
                      {!selectedBackdropId ? <Check className="h-3.5 w-3.5" /> : null}
                    </button>
                    {backdropOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSelectedBackdropId(opt.id);
                          setBackdropMenuOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[11.5px]",
                          selectedBackdropId === opt.id
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-fg hover:bg-slate-100",
                        )}
                      >
                        <span className="truncate">{opt.label}</span>
                        {selectedBackdropId === opt.id ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <button
              type="button"
              data-testid="stylus-undo"
              disabled={!canUndo}
              onClick={undo}
              title="撤销 (Ctrl+Z)"
              aria-label="撤销"
              className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-white hover:text-fg disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="stylus-redo"
              disabled={!canRedo}
              onClick={redo}
              title="重做 (Ctrl+Shift+Z)"
              aria-label="重做"
              className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-white hover:text-fg disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 画布 */}
        <canvas
          ref={canvasRef}
          data-testid="stylus-surface"
          data-strokes={strokeSummary}
          data-loaded={loaded ? "true" : "false"}
          data-has-backdrop={activeBackdropUrl ? "true" : "false"}
          className={cn(
            "mt-2 w-full rounded-lg border border-stroke/70",
            tool === "eraser" ? "cursor-cell" : "cursor-crosshair",
            expanded && "flex-1",
          )}
          style={{ height: canvasHeight, touchAction: "none" }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(event) => {
            finishStroke(event);
            try {
              event.currentTarget.releasePointerCapture?.(event.pointerId);
            } catch {
              /* ignore */
            }
          }}
          onPointerCancel={finishStroke}
          onPointerLeave={(event) => {
            if (drawingRef.current && event.pointerId === activePointerIdRef.current) {
              finishStroke();
            }
            try {
              event.currentTarget.releasePointerCapture?.(event.pointerId);
            } catch {
              /* ignore */
            }
          }}
        />

        {saveError ? (
          <p
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-danger/10 px-2 py-1 text-[10.5px] text-danger"
            data-testid="stylus-save-error"
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            {saveError}
          </p>
        ) : null}

        {actionNotice ? (
          <p
            className="mt-2 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] text-emerald-700"
            data-testid="stylus-action-notice"
          >
            {actionNotice}
          </p>
        ) : null}

        {/* 转公式识别结果卡片 */}
        {formulaResult ? (
          <div
            data-testid="stylus-formula-result"
            className="mt-2.5 rounded-xl border border-primary/25 bg-primary/[0.04] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-primary">
                <Sigma className="h-3.5 w-3.5" />
                手写公式识别结果
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const text = formulaResult.formulas.length > 0 ? formulaResult.formulas.join("\n") : formulaResult.markdown;
                    void navigator.clipboard.writeText(text).then(() => {
                      setCopiedFormula(true);
                      window.setTimeout(() => setCopiedFormula(false), 1800);
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-stroke bg-white px-2 py-1 text-[10.5px] text-fg hover:border-primary/40"
                >
                  {copiedFormula ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedFormula ? "已复制" : "复制 LaTeX"}
                </button>
                <button
                  type="button"
                  data-testid="stylus-insert-formula-note"
                  disabled={savingFormulaNote}
                  onClick={() => void handleSaveFormulaToNotes()}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {savingFormulaNote ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  写入笔记
                </button>
              </div>
            </div>
            <div className="mt-2 rounded-lg bg-white/90 px-3 py-2 text-[13px] text-fg">
              <KatexMarkdown content={formulaResult.markdown} compact />
            </div>
          </div>
        ) : null}

        {/* 圈画语境问答结果卡片（来自 /sessions/{id}/region-ask，含当堂音频时间窗上下文） */}
        {regionResult ? (
          <div
            data-testid="stylus-region-ask-result"
            className="mt-2.5 rounded-xl border border-primary/25 bg-primary/[0.04] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-primary">
                  <Bot className="h-3.5 w-3.5" />
                  当堂语境圈画解析
                </span>
                {regionResult.audioStartMs != null ? (
                  <span
                    data-testid="stylus-region-audio-window"
                    className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700"
                  >
                    音频窗 {formatClock(regionResult.audioStartMs)}
                    {regionResult.audioEndMs != null ? `–${formatClock(regionResult.audioEndMs)}` : ""}
                  </span>
                ) : null}
                {regionResult.matchedLatex?.length ? (
                  <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-700">
                    匹配 {regionResult.matchedLatex.length} 条公式
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="stylus-region-save-note"
                  disabled={savingRegionNote}
                  onClick={() => void handleSaveRegionResultToNotes()}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {savingRegionNote ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  写入笔记
                </button>
                <button
                  type="button"
                  data-testid="stylus-region-continue-agent"
                  disabled={jumpingToAgent}
                  onClick={() => void handleContinueInAgent()}
                  className="inline-flex items-center gap-1 rounded-lg border border-stroke bg-white px-2 py-1 text-[10.5px] text-fg hover:border-primary/40 disabled:opacity-50"
                >
                  {jumpingToAgent ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  去 AI 助教追问
                </button>
              </div>
            </div>
            <div className="mt-2 rounded-lg bg-white/90 px-3 py-2 text-[13px] text-fg">
              <KatexMarkdown content={regionResult.answerMd} compact />
            </div>
          </div>
        ) : null}

        {/* 可选圈画提问补充输入 */}
        <div className="mt-2 flex items-center gap-1.5">
          <input
            type="text"
            data-testid="stylus-region-question-input"
            value={regionQuestion}
            onChange={(e) => setRegionQuestion(e.target.value)}
            placeholder="可选：补充圈画提问（默认结合当堂音频解释圈选区域）"
            className="input-base !min-h-[32px] flex-1 !rounded-lg !px-2.5 !py-1 !text-[11.5px]"
          />
        </div>

        {/* 底部闭环操作栏：保存同步 / 清空 / 一键转公式 / 一键语境问 AI */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void save()}
              className="btn-ghost !min-h-[32px] !px-3 !py-1 !text-[11.5px]"
            >
              <Save className="h-3.5 w-3.5" />
              {saveError ? "重试保存" : "保存批注"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (strokesRef.current.length === 0) return;
                setConfirmClearOpen(true);
              }}
              className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11.5px] text-fg-subtle hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="stylus-to-formula"
              disabled={convertingFormula}
              onClick={() => void handleConvertToFormula()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/90 px-2.5 py-1 text-[11.5px] font-medium text-violet-700 transition hover:bg-violet-100 disabled:opacity-50 dark:border-violet-400/25 dark:bg-violet-500/15 dark:text-violet-300"
            >
              {convertingFormula ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sigma className="h-3.5 w-3.5" />}
              转公式
            </button>
            <button
              type="button"
              data-testid="stylus-ask-ai"
              disabled={askingAi}
              onClick={() => void handleAskAiWithAnnotation()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary transition hover:bg-primary/15 disabled:opacity-50"
            >
              {askingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />}
              圈画问 AI
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        onConfirm={async () => {
          setConfirmClearOpen(false);
          await clear();
        }}
        title="清空当前手写批注？"
        consequence="将清除画布上的全部笔画并同步删除本条云端批注记录，此操作不可撤销。"
        destructiveLabel="确认清空"
        keepLabel="保留批注"
      />

      <ConfirmDialog
        open={confirmCloseOpen}
        onClose={() => setConfirmCloseOpen(false)}
        onConfirm={() => {
          setConfirmCloseOpen(false);
          markDirty(false);
          onClose?.();
        }}
        title="批注尚未保存，确定关闭？"
        consequence="当前画布还有未保存的手写修改，直接关闭将丢失本次未保存的笔画。"
        destructiveLabel="放弃修改并关闭"
        keepLabel="留下来保存"
      />

      <ConfirmDialog
        open={pendingNavHref !== null}
        onClose={() => setPendingNavHref(null)}
        onConfirm={() => {
          const href = pendingNavHref;
          setPendingNavHref(null);
          markDirty(false);
          if (href) router.push(href);
        }}
        title="手写批注尚未保存，确定离开？"
        consequence="离开当前页面后，未保存的手写批注修改将会丢失。"
        destructiveLabel="放弃并离开"
        keepLabel="留在当前页"
      />
    </>
  );

  if (expanded && typeof document !== "undefined") {
    return createPortal(editorBody, document.body);
  }
  return editorBody;
}
