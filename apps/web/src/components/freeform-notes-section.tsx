"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Maximize2, Pencil, PenTool, Plus, Trash2 } from "lucide-react";

import { FreeformBoardEditor } from "@/components/freeform-board-editor";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import type { FreeformBoardRecord } from "@/lib/db";
import {
  computeBoardBounds,
  createFreeformBoard,
  deleteFreeformBoard,
  drawSmoothStroke,
  duplicateFreeformBoard,
  listFreeformBoards,
  renameFreeformBoard,
} from "@/lib/freeform-boards";

/** 缩略图画布：实时绘制每块随心手写画板的笔迹与便签缩略预览。 */
function BoardThumbnail({ board }: { board: FreeformBoardRecord }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 320;
    const h = 190;
    canvas.width = w;
    canvas.height = h;

    ctx.fillStyle = "#FCFDFE";
    ctx.fillRect(0, 0, w, h);

    // Subtle background pattern
    if (board.paperStyle === "dots") {
      ctx.fillStyle = "rgba(100, 116, 139, 0.2)";
      for (let x = 14; x < w; x += 18) {
        for (let y = 14; y < h; y += 18) {
          ctx.beginPath();
          ctx.arc(x, y, 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (board.paperStyle === "grid") {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 16; x < w; x += 20) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = 16; y < h; y += 20) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    } else if (board.paperStyle === "lined") {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = 24; y < h; y += 22) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }

    const bounds = computeBoardBounds(board.strokes || [], board.stickyNotes || []);
    if (!bounds) return;

    const pad = 36;
    const contentW = Math.max(80, bounds.maxX - bounds.minX + pad * 2);
    const contentH = Math.max(60, bounds.maxY - bounds.minY + pad * 2);
    const scale = Math.min((w - 16) / contentW, (h - 16) / contentH);
    const midX = (bounds.minX + bounds.maxX) / 2;
    const midY = (bounds.minY + bounds.maxY) / 2;

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.translate(-midX, -midY);

    for (const stroke of board.strokes || []) {
      drawSmoothStroke(ctx, stroke);
    }
    for (const note of board.stickyNotes || []) {
      ctx.fillStyle = note.color || "#FEF3C7";
      ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
      ctx.lineWidth = Math.max(1, 1.5 / scale);
      ctx.beginPath();
      ctx.roundRect(note.x, note.y, note.width, note.height, 12);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }, [board]);

  const isEmpty = (board.strokes?.length || 0) === 0 && (board.stickyNotes?.length || 0) === 0;

  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-stroke/55 bg-[#FCFDFE]">
      <canvas ref={canvasRef} className="h-full w-full object-cover" />
      {isEmpty ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-400">
          <PenTool className="h-5 w-5 opacity-55" />
          <span className="text-[11px]">点击进入全屏手写</span>
        </div>
      ) : null}
      <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-slate-900/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
        <Maximize2 className="h-2.5 w-2.5" />
        全屏书写
      </span>
    </div>
  );
}

/** UI 模块：记笔记页「随心手写画板」管理区（新建、预览、全屏无限画布书写、重命名、复制、删除）。 */
export function FreeformNotesSection({
  selectedCourseId,
  selectedCourseName,
  createSignal = 0,
}: {
  selectedCourseId?: string;
  selectedCourseName?: string | null;
  /** 外部顶栏按钮点击“新建手写画板”时递增触发 */
  createSignal?: number;
}) {
  const [boards, setBoards] = useState<FreeformBoardRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeBoard, setActiveBoard] = useState<FreeformBoardRecord | null>(null);
  const [renameTarget, setRenameTarget] = useState<FreeformBoardRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FreeformBoardRecord | null>(null);
  const lastCreateSignalRef = useRef(createSignal);

  const refreshBoards = useCallback(async () => {
    const list = await listFreeformBoards();
    setBoards(list);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refreshBoards();
  }, [refreshBoards]);

  const handleCreateAndOpen = useCallback(async () => {
    const created = await createFreeformBoard({
      courseId: selectedCourseId || null,
      courseName: selectedCourseName || null,
    });
    setBoards((prev) => [created, ...prev]);
    setActiveBoard(created);
  }, [selectedCourseId, selectedCourseName]);

  useEffect(() => {
    if (createSignal > 0 && createSignal !== lastCreateSignalRef.current) {
      lastCreateSignalRef.current = createSignal;
      void handleCreateAndOpen();
    }
  }, [createSignal, handleCreateAndOpen]);

  const visibleBoards = useMemo(() => {
    if (!selectedCourseId) return boards;
    return boards.filter((b) => b.courseId === selectedCourseId);
  }, [boards, selectedCourseId]);

  const handleBoardSaved = useCallback((updated: FreeformBoardRecord) => {
    setBoards((prev) => {
      const rest = prev.filter((b) => b.id !== updated.id);
      return [updated, ...rest];
    });
  }, []);

  const handleDeleteById = useCallback(async (boardId: string) => {
    await deleteFreeformBoard(boardId);
    setBoards((prev) => prev.filter((b) => b.id !== boardId));
  }, []);

  const handleDuplicate = async (boardId: string) => {
    const copy = await duplicateFreeformBoard(boardId);
    if (copy) {
      setBoards((prev) => [copy, ...prev]);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const updated = await renameFreeformBoard(renameTarget.id, renameDraft);
    if (updated) {
      handleBoardSaved(updated);
    }
    setRenameTarget(null);
  };

  return (
    <>
      <section
        data-testid="notes-freeform-section"
        className="liquid-glass-card min-w-0 overflow-hidden rounded-2xl p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stroke/50 pb-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[16px] font-semibold text-fg">随心手写画板</h2>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-primary">
                {visibleBoards.length} 块
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-fg-subtle">
              点击进入全屏超大画布 · 支持双指放大缩小、自由拖动与便签记录
            </p>
          </div>
          <button
            type="button"
            data-testid="freeform-create-btn"
            onClick={() => void handleCreateAndOpen()}
            className="liquid-glass-primary pressable inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold"
          >
            <Plus className="h-4 w-4" />
            新建手写画板
          </button>
        </div>

        {!loaded ? (
          <p className="py-6 text-center text-[12px] text-fg-subtle">正在加载手写画板…</p>
        ) : visibleBoards.length === 0 ? (
          <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-stroke/80 bg-white/40 px-4 py-7 text-center dark:bg-white/5">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <PenTool className="h-5 w-5" />
            </span>
            <p className="mt-2.5 text-[13.5px] font-medium text-fg">
              {selectedCourseName ? `「${selectedCourseName}」还没有手写画板` : "还没有随心手写画板"}
            </p>
            <p className="mt-1 max-w-md text-[11.5px] text-fg-subtle">
              适合推导数学公式、画思维导图与课堂板书草稿——点击下方立即开启全屏超大画布，双指缩放拖动绝不写不下。
            </p>
            <button
              type="button"
              onClick={() => void handleCreateAndOpen()}
              className="btn-primary mt-3.5 inline-flex items-center gap-1.5 !rounded-full !px-4 !py-2 !text-[12.5px]"
            >
              <Plus className="h-4 w-4" />
              新建第一块手写画板
            </button>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleBoards.map((board) => {
              const strokeCount = board.strokes?.length || 0;
              const noteCount = board.stickyNotes?.length || 0;
              const timeStr = new Date(board.updatedAt).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              });
              return (
                <div
                  key={board.id}
                  data-testid={`freeform-card-${board.id}`}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-white/70 bg-white/75 p-2.5 shadow-xs transition hover:border-primary/35 hover:bg-white/95 hover:shadow-md dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
                >
                  <button
                    type="button"
                    data-testid={`freeform-open-${board.id}`}
                    onClick={() => setActiveBoard(board)}
                    className="w-full text-left"
                  >
                    <BoardThumbnail board={board} />
                  </button>

                  <div className="mt-2.5 flex items-start justify-between gap-2 px-1">
                    <button
                      type="button"
                      onClick={() => setActiveBoard(board)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <h3 className="truncate text-[13.5px] font-semibold text-fg group-hover:text-primary">
                        {board.title}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                        {board.courseName ? (
                          <span className="rounded bg-primary/10 px-1.5 py-0.2 font-medium text-primary">
                            {board.courseName}
                          </span>
                        ) : null}
                        <span>{strokeCount} 笔</span>
                        {noteCount > 0 ? <span>· {noteCount} 便签</span> : null}
                        <span>· {timeStr}</span>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`重命名 ${board.title}`}
                        title="重命名"
                        onClick={() => {
                          setRenameTarget(board);
                          setRenameDraft(board.title);
                        }}
                        className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`复制 ${board.title}`}
                        title="复制副本"
                        onClick={() => void handleDuplicate(board.id)}
                        className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        data-testid={`freeform-delete-${board.id}`}
                        aria-label={`删除 ${board.title}`}
                        title="删除画板"
                        onClick={() => setDeleteTarget(board)}
                        className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-rose-500/10 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {activeBoard ? (
        <FreeformBoardEditor
          key={activeBoard.id}
          board={activeBoard}
          onSaved={handleBoardSaved}
          onDeleteBoard={handleDeleteById}
          onClose={() => {
            setActiveBoard(null);
            void refreshBoards();
          }}
        />
      ) : null}

      <Dialog
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="重命名手写画板"
      >
        <form onSubmit={(e) => void handleRenameSubmit(e)} className="space-y-3">
          <input
            type="text"
            data-autofocus
            maxLength={50}
            required
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            placeholder="输入新的画板名称"
            className="input-base w-full"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRenameTarget(null)} className="btn-ghost">
              取消
            </button>
            <button type="submit" className="btn-primary">
              保存名称
            </button>
          </div>
        </form>
      </Dialog>

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        importance="medium"
        title={deleteTarget ? `删除手写画板「${deleteTarget.title}」？` : "删除手写画板？"}
        description="删除后该画板内的所有手写笔迹与文字便签将被永久清除，无法恢复。"
        onConfirm={async () => {
          if (!deleteTarget) return;
          await handleDeleteById(deleteTarget.id);
        }}
      />
    </>
  );
}
