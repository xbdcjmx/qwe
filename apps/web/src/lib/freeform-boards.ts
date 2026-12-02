"use client";

import {
  getDb,
  type FreeformBoardRecord,
  type FreeformPaperStyle,
  type FreeformStickyNote,
  type InkStroke,
} from "./db";

function generateBoardId(): string {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID().replace(/-/g, "");
  }
  return `fb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** 列出当前账号的全部手写随心记画板（按最近编辑倒序）。 */
export async function listFreeformBoards(): Promise<FreeformBoardRecord[]> {
  if (typeof window === "undefined") return [];
  try {
    const db = getDb();
    const list = await db.freeformBoards.orderBy("updatedAt").reverse().toArray();
    return list;
  } catch {
    return [];
  }
}

/** 读取单块手写随心记画板详情。 */
export async function getFreeformBoard(id: string): Promise<FreeformBoardRecord | null> {
  if (typeof window === "undefined" || !id) return null;
  try {
    const db = getDb();
    return (await db.freeformBoards.get(id)) ?? null;
  } catch {
    return null;
  }
}

/** 新建一块空白随心手写画板并持久化到 IndexedDB。 */
export async function createFreeformBoard(options?: {
  title?: string;
  courseId?: string | null;
  courseName?: string | null;
  paperStyle?: FreeformPaperStyle;
}): Promise<FreeformBoardRecord> {
  const now = Date.now();
  const dateLabel = new Date(now).toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
  const baseTitle =
    options?.title?.trim() ||
    (options?.courseName ? `${options.courseName} 手写板` : `随心手写 ${dateLabel}`);

  const record: FreeformBoardRecord = {
    id: generateBoardId(),
    title: baseTitle,
    courseId: options?.courseId ?? null,
    courseName: options?.courseName ?? null,
    paperStyle: options?.paperStyle ?? "dots",
    strokes: [],
    stickyNotes: [],
    createdAt: now,
    updatedAt: now,
  };
  const db = getDb();
  await db.freeformBoards.put(record);
  return record;
}

/** 保存画板全部笔画、便签、纸张背景与视口位置。 */
export async function saveFreeformBoard(board: FreeformBoardRecord): Promise<FreeformBoardRecord> {
  const updated: FreeformBoardRecord = {
    ...board,
    updatedAt: Date.now(),
  };
  const db = getDb();
  await db.freeformBoards.put(updated);
  return updated;
}

/** 重命名手写画板。 */
export async function renameFreeformBoard(id: string, nextTitle: string): Promise<FreeformBoardRecord | null> {
  const existing = await getFreeformBoard(id);
  if (!existing) return null;
  const cleaned = nextTitle.trim() || existing.title;
  return saveFreeformBoard({ ...existing, title: cleaned });
}

/** 复制一份独立的手写画板副本。 */
export async function duplicateFreeformBoard(id: string): Promise<FreeformBoardRecord | null> {
  const existing = await getFreeformBoard(id);
  if (!existing) return null;
  const now = Date.now();
  const copy: FreeformBoardRecord = {
    ...existing,
    id: generateBoardId(),
    title: `${existing.title}（副本）`,
    strokes: existing.strokes.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    })),
    stickyNotes: existing.stickyNotes.map((n) => ({ ...n, id: generateBoardId() })),
    createdAt: now,
    updatedAt: now,
  };
  const db = getDb();
  await db.freeformBoards.put(copy);
  return copy;
}

/** 永久删除手写画板。 */
export async function deleteFreeformBoard(id: string): Promise<void> {
  if (typeof window === "undefined" || !id) return;
  const db = getDb();
  await db.freeformBoards.delete(id);
}

/** 计算画板所有笔画与便签的世界坐标外接矩形（供“适配全图”与高清导出使用）。 */
export function computeBoardBounds(
  strokes: InkStroke[],
  stickyNotes: FreeformStickyNote[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const s of strokes) {
    if (!s.points?.length) continue;
    const pad = Math.max(4, s.width || 2);
    for (const pt of s.points) {
      if (pt.x - pad < minX) minX = pt.x - pad;
      if (pt.y - pad < minY) minY = pt.y - pad;
      if (pt.x + pad > maxX) maxX = pt.x + pad;
      if (pt.y + pad > maxY) maxY = pt.y + pad;
    }
  }
  for (const note of stickyNotes) {
    if (note.x < minX) minX = note.x;
    if (note.y < minY) minY = note.y;
    if (note.x + note.width > maxX) maxX = note.x + note.width;
    if (note.y + note.height > maxY) maxY = note.y + note.height;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/** 使用二次贝塞尔中点平滑算法在 2D Context 上绘制一条笔画（支持钢笔与荧光笔）。 */
export function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
): void {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;
  const isHighlighter = stroke.tool === "highlighter";

  ctx.save();
  ctx.globalAlpha = stroke.opacity ?? (isHighlighter ? 0.34 : 1);
  ctx.globalCompositeOperation = isHighlighter ? "multiply" : "source-over";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(0.8, stroke.width || 2.2);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, Math.max(0.8, (stroke.width || 2.2) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
  } else {
    for (let i = 1; i < pts.length - 1; i += 1) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** 将手写画板导出为裁剪后的高清 PNG Blob（自动包含纸张网格、全部笔迹与便签文字）。 */
export async function exportBoardToPngBlob(board: FreeformBoardRecord): Promise<Blob | null> {
  const bounds = computeBoardBounds(board.strokes, board.stickyNotes);
  const pad = 80;
  const minX = bounds ? bounds.minX - pad : -400;
  const minY = bounds ? bounds.minY - pad : -300;
  const maxX = bounds ? bounds.maxX + pad : 400;
  const maxY = bounds ? bounds.maxY + pad : 300;

  const worldW = Math.max(400, maxX - minX);
  const worldH = Math.max(300, maxY - minY);
  const maxPx = 2800;
  const scale = Math.min(2, maxPx / Math.max(worldW, worldH));
  const outW = Math.round(worldW * scale);
  const outH = Math.round(worldH * scale);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#FCFDFE";
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);

  // Paper background pattern
  const step = 32;
  const startX = Math.floor(minX / step) * step;
  const startY = Math.floor(minY / step) * step;
  if (board.paperStyle === "dots") {
    ctx.fillStyle = "rgba(100, 116, 139, 0.22)";
    for (let x = startX; x <= maxX; x += step) {
      for (let y = startY; y <= maxY; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (board.paperStyle === "grid") {
    ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= maxX; x += step) {
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
    }
    for (let y = startY; y <= maxY; y += step) {
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
    }
    ctx.stroke();
  } else if (board.paperStyle === "lined") {
    ctx.strokeStyle = "rgba(148, 163, 184, 0.26)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = startY; y <= maxY; y += 36) {
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
    }
    ctx.stroke();
  }

  for (const stroke of board.strokes) {
    drawSmoothStroke(ctx, stroke);
  }

  // Render sticky notes onto export PNG
  for (const note of board.stickyNotes) {
    ctx.save();
    ctx.fillStyle = note.color || "#FEF3C7";
    ctx.strokeStyle = "rgba(15, 23, 42, 0.12)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(note.x, note.y, note.width, note.height, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#1E293B";
    ctx.font = "15px -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    const lines = (note.text || "").split(/\r?\n/);
    let ty = note.y + 28;
    for (const rawLine of lines) {
      if (ty > note.y + note.height - 12) break;
      ctx.fillText(rawLine.slice(0, 36), note.x + 14, ty, note.width - 28);
      ty += 22;
    }
    ctx.restore();
  }

  ctx.restore();

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}
