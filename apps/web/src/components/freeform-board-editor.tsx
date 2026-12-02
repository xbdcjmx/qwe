"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import {
  ArrowLeft,
  Check,
  Download,
  Eraser,
  Focus,
  Grid2x2,
  Hand,
  Highlighter,
  Maximize2,
  Minus,
  MoreHorizontal,
  PenLine,
  Plus,
  Redo2,
  StickyNote,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import { ConfirmDialog } from "@/components/ui/dialog";
import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import type {
  FreeformBoardRecord,
  FreeformPaperStyle,
  FreeformStickyNote,
  InkStroke,
} from "@/lib/db";
import {
  computeBoardBounds,
  drawSmoothStroke,
  exportBoardToPngBlob,
  saveFreeformBoard,
} from "@/lib/freeform-boards";
import { hapticTap } from "@/lib/haptics";

type FreeformTool = "pen" | "highlighter" | "eraser" | "pan" | "sticky";

interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

interface BoardSnapshot {
  strokes: InkStroke[];
  stickyNotes: FreeformStickyNote[];
}

const WORLD_HALF = 5000;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 4.0;
const MAX_HISTORY = 50;

const PEN_COLORS = [
  { hex: "#111827", label: "曜石黑" },
  { hex: "#2563EB", label: "晴空蓝" },
  { hex: "#DC2626", label: "批注红" },
  { hex: "#059669", label: "森林绿" },
  { hex: "#7C3AED", label: "紫罗兰" },
  { hex: "#D97706", label: "琥珀橙" },
  { hex: "#0891B2", label: "湖水青" },
  { hex: "#DB2777", label: "玫红" },
];

const HIGHLIGHTER_COLORS = [
  { hex: "#FACC15", label: "荧光黄" },
  { hex: "#38BDF8", label: "荧光蓝" },
  { hex: "#4ADE80", label: "荧光绿" },
  { hex: "#F472B6", label: "荧光粉" },
  { hex: "#C084FC", label: "荧光紫" },
  { hex: "#FB923C", label: "荧光橙" },
];

const STICKY_COLORS = ["#FEF3C7", "#DBEAFE", "#DCFCE7", "#FCE7F3", "#EDE9FE"];

const SIZE_OPTIONS = [
  { id: "xs", label: "极细", width: 1.8 },
  { id: "sm", label: "细", width: 3.0 },
  { id: "md", label: "中", width: 5.0 },
  { id: "lg", label: "粗", width: 8.5 },
  { id: "xl", label: "特粗", width: 14.0 },
] as const;

const PAPER_STYLES: { id: FreeformPaperStyle; label: string }[] = [
  { id: "dots", label: "点阵" },
  { id: "grid", label: "方格" },
  { id: "lined", label: "横线" },
  { id: "blank", label: "纯白" },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    const ox = px - ax;
    const oy = py - ay;
    return ox * ox + oy * oy;
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ox = px - projX;
  const oy = py - projY;
  return ox * ox + oy * oy;
}

function hitTestStrokeWorld(stroke: InkStroke, wx: number, wy: number, radius: number): boolean {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;
  const effR = radius + (stroke.width || 2) * 0.5;
  const r2 = effR * effR;
  if (pts.length === 1) {
    const dx = pts[0].x - wx;
    const dy = pts[0].y - wy;
    return dx * dx + dy * dy <= r2;
  }
  for (let i = 0; i < pts.length - 1; i += 1) {
    if (pointToSegmentDistSq(wx, wy, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= r2) {
      return true;
    }
  }
  return false;
}

function cloneStrokes(list: InkStroke[]): InkStroke[] {
  return list.map((s) => ({
    ...s,
    points: s.points.map((p) => ({ ...p })),
  }));
}

function cloneStickies(list: FreeformStickyNote[]): FreeformStickyNote[] {
  return list.map((n) => ({ ...n }));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error("读取导出图片失败"));
    reader.readAsDataURL(blob);
  });
}

/**
 * 类 Apple Freeform（随心记）全屏无限感手写画板：
 * - 10,000 × 10,000 超大世界坐标画布，手机上彻底告别写不下；
 * - 任意工具下双指捏合缩放（20%–400%）+ 双指平滑拖动，另有单指抓手拖动模式；
 * - 自动防捏合误触落笔、压感平滑贝塞尔笔迹、钢笔/荧光笔/笔画橡皮/彩色便签/多纸张背景；
 * - 完整撤销重做、适配全图防迷路、高清 PNG 导出与本地自动持久化。
 */
export function FreeformBoardEditor({
  board,
  onSaved,
  onDeleteBoard,
  onClose,
}: {
  board: FreeformBoardRecord;
  onSaved: (updated: FreeformBoardRecord) => void;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [title, setTitle] = useState(board.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [paperStyle, setPaperStyle] = useState<FreeformPaperStyle>(board.paperStyle || "dots");
  const [tool, setTool] = useState<FreeformTool>("pen");
  const [penColor, setPenColor] = useState("#111827");
  const [highlighterColor, setHighlighterColor] = useState("#FACC15");
  const [strokeWidth, setStrokeWidth] = useState<number>(3.0);
  const [styleDrawerOpen, setStyleDrawerOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<FreeformStickyNote[]>(() =>
    cloneStickies(board.stickyNotes || []),
  );
  const [activeStickyId, setActiveStickyId] = useState<string | null>(null);
  const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number } | null>(null);
  const [cameraView, setCameraView] = useState<CameraState>(() => ({
    x: board.viewport?.x ?? 0,
    y: board.viewport?.y ?? 0,
    zoom: board.viewport?.zoom ?? 1,
  }));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const strokesRef = useRef<InkStroke[]>(cloneStrokes(board.strokes || []));
  const stickiesRef = useRef<FreeformStickyNote[]>(cloneStickies(board.stickyNotes || []));
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const cameraRef = useRef<CameraState>({
    x: board.viewport?.x ?? 0,
    y: board.viewport?.y ?? 0,
    zoom: board.viewport?.zoom ?? 1,
  });
  const initializedCameraRef = useRef(Boolean(board.viewport));
  const paperStyleRef = useRef<FreeformPaperStyle>(board.paperStyle || "dots");
  const titleRef = useRef(board.title);
  const boardMetaRef = useRef(board);

  // Undo/Redo stacks
  const undoStackRef = useRef<BoardSnapshot[]>([]);
  const redoStackRef = useRef<BoardSnapshot[]>([]);

  // Pointer & pinch tracking
  const pointersRef = useRef<Map<number, { x: number; y: number; pointerType: string }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startZoom: number;
    startCamX: number;
    startCamY: number;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startCamX: number;
    startCamY: number;
  } | null>(null);
  const drawPointerIdRef = useRef<number | null>(null);
  const erasedDuringDragRef = useRef(false);
  const pinchCooldownRef = useRef(false);
  const spacePressedRef = useRef(false);

  // Sticky note dragging
  const stickyDragRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const rafRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    paperStyleRef.current = paperStyle;
    scheduleRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperStyle]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    stickiesRef.current = stickyNotes;
  }, [stickyNotes]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 1800);
  }, []);

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  const pushHistorySnapshot = useCallback(() => {
    undoStackRef.current.push({
      strokes: cloneStrokes(strokesRef.current),
      stickyNotes: cloneStickies(stickiesRef.current),
    });
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSaveState("saving");
    try {
      const next: FreeformBoardRecord = {
        ...boardMetaRef.current,
        title: titleRef.current.trim() || boardMetaRef.current.title || "未命名画板",
        paperStyle: paperStyleRef.current,
        strokes: cloneStrokes(strokesRef.current),
        stickyNotes: cloneStickies(stickiesRef.current),
        viewport: { ...cameraRef.current },
        updatedAt: Date.now(),
      };
      const saved = await saveFreeformBoard(next);
      boardMetaRef.current = saved;
      onSaved(saved);
    } finally {
      setSaveState("saved");
    }
  }, [onSaved]);

  const scheduleSave = useCallback(() => {
    setSaveState("saving");
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave();
    }, 500);
  }, [flushSave]);

  const clampCamera = useCallback((cam: CameraState, viewW: number, viewH: number): CameraState => {
    const z = clamp(cam.zoom, MIN_ZOOM, MAX_ZOOM);
    // Allow panning all the way to WORLD_HALF in every direction
    const minX = viewW * 0.5 - WORLD_HALF * z;
    const maxX = viewW * 0.5 + WORLD_HALF * z;
    const minY = viewH * 0.5 - WORLD_HALF * z;
    const maxY = viewH * 0.5 + WORLD_HALF * z;
    return {
      zoom: z,
      x: clamp(cam.x, minX, maxX),
      y: clamp(cam.y, minY, maxY),
    };
  }, []);

  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    if (!initializedCameraRef.current) {
      initializedCameraRef.current = true;
      cameraRef.current = { x: w / 2, y: h / 2, zoom: 1 };
      setCameraView({ ...cameraRef.current });
      setZoomPercent(100);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const cam = cameraRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Base soft paper background
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);

    // World bounds visual canvas sheet (-5000..5000)
    ctx.fillStyle = "#FCFDFE";
    ctx.fillRect(-WORLD_HALF, -WORLD_HALF, WORLD_HALF * 2, WORLD_HALF * 2);

    // Visible world window
    const visMinX = Math.max(-WORLD_HALF, -cam.x / cam.zoom - 64);
    const visMaxX = Math.min(WORLD_HALF, (w - cam.x) / cam.zoom + 64);
    const visMinY = Math.max(-WORLD_HALF, -cam.y / cam.zoom - 64);
    const visMaxY = Math.min(WORLD_HALF, (h - cam.y) / cam.zoom + 64);

    // Adaptive paper pattern
    const style = paperStyleRef.current;
    const baseStep = style === "lined" ? 38 : 32;
    const step = cam.zoom < 0.35 ? baseStep * 4 : cam.zoom < 0.65 ? baseStep * 2 : baseStep;
    const startX = Math.floor(visMinX / step) * step;
    const startY = Math.floor(visMinY / step) * step;

    if (style === "dots") {
      ctx.fillStyle = "rgba(100, 116, 139, 0.24)";
      const dotR = clamp(1.35 / Math.sqrt(cam.zoom), 0.9, 2.4);
      for (let gx = startX; gx <= visMaxX; gx += step) {
        for (let gy = startY; gy <= visMaxY; gy += step) {
          ctx.beginPath();
          ctx.arc(gx, gy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (style === "grid") {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
      ctx.lineWidth = 1 / cam.zoom;
      ctx.beginPath();
      for (let gx = startX; gx <= visMaxX; gx += step) {
        ctx.moveTo(gx, visMinY);
        ctx.lineTo(gx, visMaxY);
      }
      for (let gy = startY; gy <= visMaxY; gy += step) {
        ctx.moveTo(visMinX, gy);
        ctx.lineTo(visMaxX, gy);
      }
      ctx.stroke();
    } else if (style === "lined") {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.26)";
      ctx.lineWidth = 1 / cam.zoom;
      ctx.beginPath();
      for (let gy = startY; gy <= visMaxY; gy += step) {
        ctx.moveTo(visMinX, gy);
        ctx.lineTo(visMaxX, gy);
      }
      ctx.stroke();
    }

    // Subtle world outer boundary frame
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 2 / cam.zoom;
    ctx.setLineDash([12 / cam.zoom, 8 / cam.zoom]);
    ctx.strokeRect(-WORLD_HALF, -WORLD_HALF, WORLD_HALF * 2, WORLD_HALF * 2);
    ctx.setLineDash([]);

    // Draw all committed strokes (skip offscreen strokes via quick AABB culling)
    for (const stroke of strokesRef.current) {
      drawSmoothStroke(ctx, stroke);
    }

    // Draw active live stroke
    if (activeStrokeRef.current) {
      drawSmoothStroke(ctx, activeStrokeRef.current);
    }

    ctx.restore();
  }, []);

  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      renderCanvas();
    });
  }, [renderCanvas]);

  const applyCamera = useCallback(
    (nextCam: CameraState) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const clamped = clampCamera(nextCam, rect?.width || 390, rect?.height || 800);
      cameraRef.current = clamped;
      setCameraView(clamped);
      setZoomPercent(Math.round(clamped.zoom * 100));
      scheduleRender();
    },
    [clampCamera, scheduleRender],
  );

  // Resize observer & initial render
  useEffect(() => {
    if (!mounted) return;
    const container = containerRef.current;
    if (!container) return;
    scheduleRender();
    const ro = new ResizeObserver(() => scheduleRender());
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [mounted, scheduleRender]);

  // Register Android back button / modal stack + save on leave
  const handleClose = useCallback(async () => {
    await flushSave();
    onClose();
  }, [flushSave, onClose]);

  useEffect(() => {
    const dialogId = "freeform-board-editor";
    pushDialog(dialogId, () => {
      void handleClose();
    });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flushSave();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !editingTitle && !activeStickyId) {
        spacePressedRef.current = true;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !editingTitle && !activeStickyId) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") spacePressedRef.current = false;
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      popDialog(dialogId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStickyId, editingTitle, flushSave, handleClose]);

  const handleUndo = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push({
      strokes: cloneStrokes(strokesRef.current),
      stickyNotes: cloneStickies(stickiesRef.current),
    });
    strokesRef.current = prev.strokes;
    stickiesRef.current = prev.stickyNotes;
    setStickyNotes(prev.stickyNotes);
    syncHistoryFlags();
    scheduleRender();
    scheduleSave();
  }, [scheduleRender, scheduleSave, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push({
      strokes: cloneStrokes(strokesRef.current),
      stickyNotes: cloneStickies(stickiesRef.current),
    });
    strokesRef.current = next.strokes;
    stickiesRef.current = next.stickyNotes;
    setStickyNotes(next.stickyNotes);
    syncHistoryFlags();
    scheduleRender();
    scheduleSave();
  }, [scheduleRender, scheduleSave, syncHistoryFlags]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    const cam = cameraRef.current;
    return {
      sx,
      sy,
      wx: (sx - cam.x) / cam.zoom,
      wy: (sy - cam.y) / cam.zoom,
    };
  };

  const addStickyAt = useCallback(
    (wx: number, wy: number) => {
      pushHistorySnapshot();
      const color = STICKY_COLORS[stickiesRef.current.length % STICKY_COLORS.length];
      const newNote: FreeformStickyNote = {
        id: `sn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        x: clamp(wx - 95, -WORLD_HALF + 20, WORLD_HALF - 220),
        y: clamp(wy - 70, -WORLD_HALF + 20, WORLD_HALF - 180),
        width: 196,
        height: 150,
        text: "",
        color,
      };
      const nextList = [...stickiesRef.current, newNote];
      stickiesRef.current = nextList;
      setStickyNotes(nextList);
      setActiveStickyId(newNote.id);
      setTool("pan");
      scheduleSave();
      hapticTap();
    },
    [pushHistorySnapshot, scheduleSave],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setStyleDrawerOpen(false);
    setMoreMenuOpen(false);
    setActiveStickyId(null);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x: sx, y: sy, pointerType: e.pointerType });

    // Two-finger pinch-zoom + pan (works regardless of current tool!)
    if (pointersRef.current.size >= 2) {
      // Cancel any accidental single-finger stroke started milliseconds earlier
      activeStrokeRef.current = null;
      drawPointerIdRef.current = null;
      panDragRef.current = null;
      pinchCooldownRef.current = true;
      setEraserCursor(null);

      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      pinchRef.current = {
        dist,
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        startZoom: cameraRef.current.zoom,
        startCamX: cameraRef.current.x,
        startCamY: cameraRef.current.y,
      };
      scheduleRender();
      return;
    }

    if (pinchCooldownRef.current) return;

    // Middle mouse button or Space+drag or Pan tool -> pan camera
    if (tool === "pan" || e.button === 1 || spacePressedRef.current) {
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        startCamX: cameraRef.current.x,
        startCamY: cameraRef.current.y,
      };
      return;
    }

    const { wx, wy } = screenToWorld(e.clientX, e.clientY);

    if (tool === "sticky") {
      addStickyAt(wx, wy);
      return;
    }

    if (tool === "eraser") {
      drawPointerIdRef.current = e.pointerId;
      erasedDuringDragRef.current = false;
      setEraserCursor({ x: sx, y: sy });
      const radius = 16 / cameraRef.current.zoom;
      const before = strokesRef.current;
      const after = before.filter((s) => !hitTestStrokeWorld(s, wx, wy, radius));
      if (after.length !== before.length) {
        pushHistorySnapshot();
        erasedDuringDragRef.current = true;
        strokesRef.current = after;
        scheduleRender();
      }
      return;
    }

    // Pen or Highlighter
    drawPointerIdRef.current = e.pointerId;
    const pressure = e.pointerType === "mouse" ? 0.5 : e.pressure > 0 ? e.pressure : 0.5;
    const isHighlighter = tool === "highlighter";
    const dynamicWidth = isHighlighter
      ? Math.max(12, strokeWidth * 4.2)
      : strokeWidth * (e.pointerType === "pen" ? 0.7 + pressure * 0.75 : 1);

    activeStrokeRef.current = {
      tool: isHighlighter ? "highlighter" : "pen",
      color: isHighlighter ? highlighterColor : penColor,
      width: dynamicWidth,
      opacity: isHighlighter ? 0.34 : 1,
      points: [{ x: wx, y: wy, pressure }],
    };
    scheduleRender();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: sx, y: sy, pointerType: e.pointerType });
    }

    // Active 2-finger pinch & pan
    if (pinchRef.current && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const curDist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const curMidX = (p1.x + p2.x) / 2;
      const curMidY = (p1.y + p2.y) / 2;
      const p = pinchRef.current;

      const nextZoom = clamp(p.startZoom * (curDist / p.dist), MIN_ZOOM, MAX_ZOOM);
      const worldMidX = (p.midX - p.startCamX) / p.startZoom;
      const worldMidY = (p.midY - p.startCamY) / p.startZoom;
      const nextCamX = curMidX - worldMidX * nextZoom;
      const nextCamY = curMidY - worldMidY * nextZoom;

      applyCamera({ x: nextCamX, y: nextCamY, zoom: nextZoom });
      return;
    }

    // Active single-finger / hand pan
    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      const d = panDragRef.current;
      applyCamera({
        x: d.startCamX + (sx - d.startX),
        y: d.startCamY + (sy - d.startY),
        zoom: cameraRef.current.zoom,
      });
      return;
    }

    if (drawPointerIdRef.current !== e.pointerId) return;

    const { wx, wy } = screenToWorld(e.clientX, e.clientY);

    if (tool === "eraser") {
      setEraserCursor({ x: sx, y: sy });
      const radius = 16 / cameraRef.current.zoom;
      const before = strokesRef.current;
      const after = before.filter((s) => !hitTestStrokeWorld(s, wx, wy, radius));
      if (after.length !== before.length) {
        if (!erasedDuringDragRef.current) {
          pushHistorySnapshot();
          erasedDuringDragRef.current = true;
        }
        strokesRef.current = after;
        scheduleRender();
      }
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;
    const lastPt = active.points[active.points.length - 1];
    const minDist = 1.4 / cameraRef.current.zoom;
    if (lastPt && Math.hypot(wx - lastPt.x, wy - lastPt.y) < minDist) {
      return;
    }
    const pressure = e.pointerType === "mouse" ? 0.5 : e.pressure > 0 ? e.pressure : 0.5;
    active.points.push({
      x: clamp(wx, -WORLD_HALF, WORLD_HALF),
      y: clamp(wy, -WORLD_HALF, WORLD_HALF),
      pressure,
    });
    scheduleRender();
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);

    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
      scheduleSave();
    }
    if (pointersRef.current.size === 0) {
      pinchCooldownRef.current = false;
    }

    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      panDragRef.current = null;
      scheduleSave();
    }

    if (drawPointerIdRef.current === e.pointerId) {
      drawPointerIdRef.current = null;
      setEraserCursor(null);

      if (tool === "eraser") {
        if (erasedDuringDragRef.current) {
          erasedDuringDragRef.current = false;
          scheduleSave();
        }
      } else if (activeStrokeRef.current) {
        const finished = activeStrokeRef.current;
        activeStrokeRef.current = null;
        if (finished.points.length > 0) {
          pushHistorySnapshot();
          strokesRef.current = [...strokesRef.current, finished];
          scheduleRender();
          scheduleSave();
        }
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = cameraRef.current;

    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      const wx = (sx - cam.x) / cam.zoom;
      const wy = (sy - cam.y) / cam.zoom;
      applyCamera({
        x: sx - wx * nextZoom,
        y: sy - wy * nextZoom,
        zoom: nextZoom,
      });
    } else {
      applyCamera({
        x: cam.x - e.deltaX,
        y: cam.y - e.deltaY,
        zoom: cam.zoom,
      });
    }
    scheduleSave();
  };

  const zoomBy = (factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cx = (rect?.width || 390) / 2;
    const cy = (rect?.height || 800) / 2;
    const cam = cameraRef.current;
    const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const wx = (cx - cam.x) / cam.zoom;
    const wy = (cy - cam.y) / cam.zoom;
    applyCamera({
      x: cx - wx * nextZoom,
      y: cy - wy * nextZoom,
      zoom: nextZoom,
    });
    scheduleSave();
  };

  const resetViewport = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cx = (rect?.width || 390) / 2;
    const cy = (rect?.height || 800) / 2;
    applyCamera({ x: cx, y: cy, zoom: 1 });
    showToast("已回到画布中心（100%）");
    scheduleSave();
  };

  const fitContentToScreen = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    const viewW = rect?.width || 390;
    const viewH = rect?.height || 800;
    const bounds = computeBoardBounds(strokesRef.current, stickiesRef.current);
    if (!bounds) {
      resetViewport();
      return;
    }
    const pad = 72;
    const contentW = Math.max(120, bounds.maxX - bounds.minX + pad * 2);
    const contentH = Math.max(120, bounds.maxY - bounds.minY + pad * 2);
    const fitZoom = clamp(Math.min((viewW - 32) / contentW, (viewH - 160) / contentH), MIN_ZOOM, 1.6);
    const midX = (bounds.minX + bounds.maxX) / 2;
    const midY = (bounds.minY + bounds.maxY) / 2;
    applyCamera({
      x: viewW / 2 - midX * fitZoom,
      y: viewH / 2 - midY * fitZoom,
      zoom: fitZoom,
    });
    showToast("已适配全部手写内容");
    scheduleSave();
  };

  const handleClearCanvas = () => {
    if (strokesRef.current.length === 0 && stickiesRef.current.length === 0) {
      setConfirmClearOpen(false);
      return;
    }
    pushHistorySnapshot();
    strokesRef.current = [];
    stickiesRef.current = [];
    setStickyNotes([]);
    setConfirmClearOpen(false);
    scheduleRender();
    scheduleSave();
    showToast("已清空画布（可撤销）");
  };

  const handleExportPng = async () => {
    if (exporting) return;
    setExporting(true);
    setMoreMenuOpen(false);
    try {
      await flushSave();
      const blob = await exportBoardToPngBlob(boardMetaRef.current);
      if (!blob) {
        showToast("导出失败，请稍后重试");
        return;
      }
      const safeName = (titleRef.current || "freeform-note").replace(/[\\/:*?"<>|]/g, "_");
      const filename = `${safeName}.png`;
      if (Capacitor.isNativePlatform()) {
        const data = await blobToBase64(blob);
        const path = `exports/freeform/${Date.now()}_${filename}`;
        await Filesystem.writeFile({
          path,
          data,
          directory: Directory.Cache,
          recursive: true,
        });
        const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
        await Share.share({ title: titleRef.current || "随心手写画板", url: uri, dialogTitle: "分享手写笔记图片" });
        showToast("已生成高清手写图片");
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast("已导出高清 PNG 图片");
      }
    } catch {
      showToast("导出图片失败，请重试");
    } finally {
      setExporting(false);
    }
  };

  const handleCyclePaper = () => {
    const idx = PAPER_STYLES.findIndex((p) => p.id === paperStyle);
    const next = PAPER_STYLES[(idx + 1) % PAPER_STYLES.length];
    setPaperStyle(next.id);
    showToast(`纸张背景：${next.label}`);
    scheduleSave();
  };

  const handleStickyPointerDown = (note: FreeformStickyNote, e: React.PointerEvent) => {
    e.stopPropagation();
    setActiveStickyId(note.id);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    stickyDragRef.current = {
      id: note.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: note.x,
      origY: note.y,
    };
  };

  const handleStickyPointerMove = (e: React.PointerEvent) => {
    const drag = stickyDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = (e.clientX - drag.startClientX) / cameraRef.current.zoom;
    const dy = (e.clientY - drag.startClientY) / cameraRef.current.zoom;
    const nextX = clamp(drag.origX + dx, -WORLD_HALF + 16, WORLD_HALF - 220);
    const nextY = clamp(drag.origY + dy, -WORLD_HALF + 16, WORLD_HALF - 160);
    setStickyNotes((prev) => {
      const updated = prev.map((n) => (n.id === drag.id ? { ...n, x: nextX, y: nextY } : n));
      stickiesRef.current = updated;
      return updated;
    });
  };

  const handleStickyPointerUp = (e: React.PointerEvent) => {
    const drag = stickyDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    stickyDragRef.current = null;
    scheduleSave();
  };

  const updateStickyText = (id: string, text: string) => {
    setStickyNotes((prev) => {
      const updated = prev.map((n) => (n.id === id ? { ...n, text } : n));
      stickiesRef.current = updated;
      return updated;
    });
    scheduleSave();
  };

  const cycleStickyColor = (id: string) => {
    pushHistorySnapshot();
    setStickyNotes((prev) => {
      const updated = prev.map((n) => {
        if (n.id !== id) return n;
        const idx = STICKY_COLORS.indexOf(n.color);
        return { ...n, color: STICKY_COLORS[(idx + 1) % STICKY_COLORS.length] };
      });
      stickiesRef.current = updated;
      return updated;
    });
    scheduleSave();
  };

  const deleteStickyNote = (id: string) => {
    pushHistorySnapshot();
    setStickyNotes((prev) => {
      const updated = prev.filter((n) => n.id !== id);
      stickiesRef.current = updated;
      return updated;
    });
    scheduleSave();
  };

  if (!mounted) return null;

  const activeColor = tool === "highlighter" ? highlighterColor : penColor;
  const activePalette = tool === "highlighter" ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const paperLabel = PAPER_STYLES.find((p) => p.id === paperStyle)?.label || "点阵";

  return createPortal(
    <div
      data-testid="freeform-board-fullscreen"
      className="fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[#F8FAFC] select-none"
    >
      {/* Fullscreen Interactive Infinite-Feel Canvas Container */}
      <div ref={containerRef} className="relative h-full w-full overflow-hidden">
        <canvas
          ref={canvasRef}
          data-testid="freeform-board-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onWheel={handleWheel}
          className={`block h-full w-full touch-none ${
            tool === "pan"
              ? "cursor-grab active:cursor-grabbing"
              : tool === "eraser"
                ? "cursor-crosshair"
                : tool === "sticky"
                  ? "cursor-copy"
                  : "cursor-crosshair"
          }`}
          style={{ touchAction: "none" }}
        />

        {/* World-Transformed Sticky Notes Layer */}
        <div
          className="pointer-events-none absolute top-0 left-0 origin-top-left"
          style={{
            transform: `translate3d(${cameraView.x}px, ${cameraView.y}px, 0) scale(${cameraView.zoom})`,
          }}
        >
          {stickyNotes.map((note) => {
            const interactive = tool === "pan" || tool === "sticky" || activeStickyId === note.id;
            return (
              <div
                key={note.id}
                data-testid={`freeform-sticky-${note.id}`}
                style={{
                  left: note.x,
                  top: note.y,
                  width: note.width,
                  minHeight: note.height,
                  backgroundColor: note.color,
                }}
                className={`absolute flex flex-col rounded-2xl border border-slate-900/10 shadow-md transition-shadow ${
                  interactive ? "pointer-events-auto" : "pointer-events-none"
                } ${activeStickyId === note.id ? "ring-2 ring-primary shadow-lg" : ""}`}
              >
                <div
                  onPointerDown={(e) => handleStickyPointerDown(note, e)}
                  onPointerMove={handleStickyPointerMove}
                  onPointerUp={handleStickyPointerUp}
                  onPointerCancel={handleStickyPointerUp}
                  className="flex cursor-grab items-center justify-between gap-1 rounded-t-2xl border-b border-slate-900/8 px-2.5 py-1.5 active:cursor-grabbing"
                  style={{ touchAction: "none" }}
                >
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => cycleStickyColor(note.id)}
                    title="切换便签颜色"
                    className="h-3.5 w-3.5 rounded-full border border-slate-900/20 bg-white/70"
                  />
                  <span className="text-[10px] font-medium text-slate-500">拖动便签</span>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => deleteStickyNote(note.id)}
                    aria-label="删除便签"
                    className="rounded p-0.5 text-slate-500 hover:bg-black/10 hover:text-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <textarea
                  value={note.text}
                  onFocus={() => setActiveStickyId(note.id)}
                  onChange={(e) => updateStickyText(note.id, e.target.value)}
                  placeholder="输入便签文字…"
                  rows={4}
                  className="w-full flex-1 resize-none bg-transparent px-2.5 py-2 text-[13px] leading-snug text-slate-800 outline-none placeholder:text-slate-500/70"
                />
              </div>
            );
          })}
        </div>

        {/* Eraser Visual Ring */}
        {tool === "eraser" && eraserCursor ? (
          <div
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-rose-500/80 bg-rose-500/10"
            style={{ left: eraserCursor.x, top: eraserCursor.y, width: 32, height: 32 }}
          />
        ) : null}

        {/* Top Floating Bar */}
        <header
          className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-3 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2 sm:px-4"
        >
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-2 py-1.5 shadow-sm backdrop-blur-xl">
            <button
              type="button"
              data-testid="freeform-close-btn"
              onClick={() => void handleClose()}
              className="pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
              aria-label="保存并返回"
              title="保存并返回"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            {editingTitle ? (
              <div className="flex items-center gap-1 pr-1">
                <input
                  type="text"
                  autoFocus
                  maxLength={50}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    setEditingTitle(false);
                    scheduleSave();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      setEditingTitle(false);
                      scheduleSave();
                    }
                  }}
                  className="w-32 rounded-lg border border-primary/50 bg-white px-2 py-0.5 text-[13px] font-semibold text-slate-800 outline-none sm:w-48"
                />
                <button
                  type="button"
                  onClick={() => {
                    setEditingTitle(false);
                    scheduleSave();
                  }}
                  className="rounded-full p-1 text-primary hover:bg-primary/10"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                title="点击重命名画板"
                className="flex min-w-0 items-center gap-1.5 pr-2 text-left"
              >
                <span className="max-w-[120px] truncate text-[13.5px] font-semibold text-slate-800 sm:max-w-[220px]">
                  {title || "未命名画板"}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {saveState === "saving" ? "保存中…" : "已保存"}
                </span>
              </button>
            )}
          </div>

          <div className="pointer-events-auto relative flex items-center gap-1 rounded-full border border-slate-200/80 bg-white/90 px-1.5 py-1.5 shadow-sm backdrop-blur-xl">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              aria-label="撤销"
              title="撤销"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              aria-label="重做"
              title="重做"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <Redo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleCyclePaper}
              aria-label="切换纸张网格"
              title={`纸张：${paperLabel}（点击切换）`}
              className="pressable inline-flex h-8 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Grid2x2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{paperLabel}</span>
            </button>
            <button
              type="button"
              data-testid="freeform-more-btn"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-label="更多操作"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {moreMenuOpen ? (
              <div className="absolute top-full right-0 mt-2 w-44 rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 text-[13px] text-slate-700 shadow-xl backdrop-blur-xl">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportPng()}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-slate-100 disabled:opacity-50"
                >
                  <Download className="h-4 w-4 text-primary" />
                  <span>{exporting ? "导出中…" : "导出高清 PNG"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    fitContentToScreen();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-slate-100"
                >
                  <Maximize2 className="h-4 w-4 text-slate-500" />
                  <span>适配全部内容</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setConfirmClearOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-amber-700 hover:bg-amber-50"
                >
                  <Eraser className="h-4 w-4" />
                  <span>清空当前画布</span>
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  data-testid="freeform-delete-board-btn"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setConfirmDeleteOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>删除此画板</span>
                </button>
              </div>
            ) : null}
          </div>
        </header>

        {/* Subtle Transient Toast */}
        {toastMsg ? (
          <div className="pointer-events-none absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-full bg-slate-900/85 px-3.5 py-1.5 text-[12px] font-medium text-white shadow-lg backdrop-blur-md">
            {toastMsg}
          </div>
        ) : null}

        {/* Right-Side Compact Zoom & Fit Controls */}
        <div className="pointer-events-auto absolute right-3 bottom-[calc(5.2rem+env(safe-area-inset-bottom))] z-30 flex flex-col items-center gap-1.5 sm:right-4 sm:bottom-6">
          <button
            type="button"
            onClick={fitContentToScreen}
            title="适配全部内容 / 找回画布"
            aria-label="适配全部内容"
            data-testid="freeform-fit-btn"
            className="pressable flex h-9 w-9 items-center justify-center rounded-full border border-slate-200/85 bg-white/92 text-slate-700 shadow-sm backdrop-blur-xl hover:bg-white"
          >
            <Focus className="h-4 w-4" />
          </button>
          <div className="flex flex-col items-center rounded-full border border-slate-200/85 bg-white/92 p-1 shadow-sm backdrop-blur-xl">
            <button
              type="button"
              onClick={() => zoomBy(1.25)}
              aria-label="放大画布"
              data-testid="freeform-zoom-in-btn"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetViewport}
              title="点击重置 100% 中心视角"
              data-testid="freeform-zoom-label"
              className="px-1 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-slate-600 hover:text-primary"
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              onClick={() => zoomBy(0.8)}
              aria-label="缩小画布"
              data-testid="freeform-zoom-out-btn"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Bottom Floating Apple Freeform-Style Tool Dock */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2 px-3 pb-[max(0.85rem,env(safe-area-inset-bottom))]">
          {/* Expandable Color & Stroke Width Popover */}
          {styleDrawerOpen && (tool === "pen" || tool === "highlighter") ? (
            <div className="pointer-events-auto w-full max-w-sm rounded-3xl border border-slate-200/85 bg-white/95 px-4 py-3 shadow-xl backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {activePalette.map((item) => {
                  const active = activeColor === item.hex;
                  return (
                    <button
                      key={item.hex}
                      type="button"
                      aria-label={item.label}
                      title={item.label}
                      onClick={() => {
                        if (tool === "highlighter") setHighlighterColor(item.hex);
                        else setPenColor(item.hex);
                      }}
                      className={`h-7 w-7 rounded-full border-2 transition ${
                        active ? "scale-110 border-primary ring-2 ring-primary/25" : "border-white shadow-xs"
                      }`}
                      style={{ backgroundColor: item.hex }}
                    />
                  );
                })}
              </div>
              <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5">
                {SIZE_OPTIONS.map((opt) => {
                  const active = strokeWidth === opt.width;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStrokeWidth(opt.width)}
                      className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[10.5px] font-medium transition ${
                        active ? "bg-primary/12 text-primary" : "text-slate-500 hover:bg-slate-100"
                      }`}
                    >
                      <span
                        className="rounded-full bg-current"
                        style={{
                          width: Math.min(18, Math.max(4, opt.width * 1.4)),
                          height: Math.min(18, Math.max(4, opt.width * 1.4)),
                        }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Main Floating Pill Dock */}
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-slate-200/85 bg-white/94 px-2 py-1.5 shadow-lg backdrop-blur-xl">
            <button
              type="button"
              data-testid="freeform-tool-pen"
              onClick={() => {
                if (tool === "pen") setStyleDrawerOpen((v) => !v);
                else {
                  setTool("pen");
                  setStyleDrawerOpen(false);
                }
              }}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition ${
                tool === "pen"
                  ? "bg-primary text-white shadow-xs"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <PenLine className="h-4 w-4" />
              <span className="hidden sm:inline">钢笔</span>
              <span
                className="h-2.5 w-2.5 rounded-full border border-white/80"
                style={{ backgroundColor: penColor }}
              />
            </button>

            <button
              type="button"
              data-testid="freeform-tool-highlighter"
              onClick={() => {
                if (tool === "highlighter") setStyleDrawerOpen((v) => !v);
                else {
                  setTool("highlighter");
                  setStyleDrawerOpen(false);
                }
              }}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition ${
                tool === "highlighter"
                  ? "bg-amber-500 text-white shadow-xs"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Highlighter className="h-4 w-4" />
              <span className="hidden sm:inline">荧光笔</span>
            </button>

            <button
              type="button"
              data-testid="freeform-tool-eraser"
              onClick={() => {
                setTool("eraser");
                setStyleDrawerOpen(false);
              }}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition ${
                tool === "eraser"
                  ? "bg-rose-500 text-white shadow-xs"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Eraser className="h-4 w-4" />
              <span className="hidden sm:inline">橡皮</span>
            </button>

            <button
              type="button"
              data-testid="freeform-tool-pan"
              onClick={() => {
                setTool("pan");
                setStyleDrawerOpen(false);
              }}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition ${
                tool === "pan"
                  ? "bg-slate-800 text-white shadow-xs"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Hand className="h-4 w-4" />
              <span className="hidden sm:inline">拖动</span>
            </button>

            <button
              type="button"
              data-testid="freeform-tool-sticky"
              onClick={() => {
                const rect = containerRef.current?.getBoundingClientRect();
                const cam = cameraRef.current;
                const centerWx = ((rect?.width || 390) / 2 - cam.x) / cam.zoom;
                const centerWy = ((rect?.height || 800) / 2 - cam.y) / cam.zoom;
                addStickyAt(centerWx, centerWy);
                setStyleDrawerOpen(false);
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium text-slate-700 transition hover:bg-slate-100"
              title="添加可拖动文字便签"
            >
              <StickyNote className="h-4 w-4 text-amber-500" />
              <span className="hidden sm:inline">便签</span>
            </button>
          </div>

          <p className="pointer-events-none text-[10.5px] text-slate-400">
            双指随时缩放与拖动画布 · 点选钢笔可调色与粗细
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        onConfirm={handleClearCanvas}
        title="清空当前画布内容？"
        consequence="将移除本页所有笔迹与便签（清空后仍可点击顶部「撤销」恢复）。"
        keepLabel="取消"
        destructiveLabel="确认清空"
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          setConfirmDeleteOpen(false);
          await onDeleteBoard(boardMetaRef.current.id);
          onClose();
        }}
        title={`永久删除画板「${title || "未命名画板"}」？`}
        consequence="删除后该手写画板内的全部笔迹与便签将无法恢复。"
        keepLabel="取消"
        destructiveLabel="永久删除"
      />
    </div>,
    document.body,
  );
}
