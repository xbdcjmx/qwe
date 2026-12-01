"use client";

import { AlertTriangle, Info, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";

import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type DeleteImportance = "low" | "medium" | "high";

interface DeleteConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  importance?: DeleteImportance;
  description?: string;
  confirmLabel?: string;
}

const IMPORTANCE_META: Record<
  DeleteImportance,
  {
    badge: string;
    defaultTip: string;
    boxClass: string;
    btnClass: string;
    icon: "low" | "medium" | "high";
  }
> = {
  low: {
    badge: "一般记录 · 低影响",
    defaultTip: "仅删除该条局部记录，不会影响整堂课的笔记、录音或课程档案。",
    boxClass: "border-slate-200/80 bg-slate-50/80 text-slate-700 dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200",
    btnClass: "bg-slate-800 text-white hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600",
    icon: "low",
  },
  medium: {
    badge: "重要学习资料 · 请核对",
    defaultTip: "包含原始录音音频、结构化笔记或记忆复习进度，删除后关联索引将一并移除且不可恢复。",
    boxClass: "border-amber-300/80 bg-amber-50/85 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/55 dark:text-amber-200",
    btnClass: "bg-amber-600 text-white hover:bg-amber-700",
    icon: "medium",
  },
  high: {
    badge: "高重要度档案 · 永久清空",
    defaultTip: "将永久清空该课堂或会议下的全部关联录音、文字稿与结构化笔记，删除后无法找回！",
    boxClass: "border-rose-300/80 bg-rose-50/90 text-rose-900 dark:border-rose-500/35 dark:bg-rose-950/55 dark:text-rose-200",
    btnClass: "bg-solid-danger text-white hover:bg-solid-danger/90",
    icon: "high",
  },
};

/** UI 组件：渲染删除confirm弹窗界面与交互。 */
export function DeleteConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  importance = "medium",
  description,
  confirmLabel = "确认删除",
}: DeleteConfirmDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = IMPORTANCE_META[importance];

  /** 执行删除确认弹窗的异步删除回调并统一管理加载态与关闭逻辑。 */
  async function handleConfirm() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "删除失败，请稍后重试");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!deleting) {
          setError(null);
          onClose();
        }
      }}
      title={title}
      description={meta.badge}
      placement="bottom"
      testId="delete-confirm-dialog"
      footer={
        <>
          <button
            type="button"
            disabled={deleting}
            onClick={() => {
              setError(null);
              onClose();
            }}
            data-testid="delete-cancel-btn"
            className="liquid-glass-action"
          >
            取消
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleConfirm()}
            data-testid="delete-confirm-btn"
            className={cn(
              "inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-medium shadow-sm transition disabled:opacity-55",
              meta.btnClass,
            )}
          >
            {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            <span>{deleting ? "正在删除…" : confirmLabel}</span>
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        <div className={cn("flex items-start gap-2.5 rounded-2xl border p-3.5 text-[12.5px] leading-relaxed", meta.boxClass)}>
          {meta.icon === "high" ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          ) : meta.icon === "medium" ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          )}
          <div className="space-y-1">
            {description ? <p className="font-medium">{description}</p> : null}
            <p className="opacity-90">{meta.defaultTip}</p>
          </div>
        </div>
        {error ? (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
