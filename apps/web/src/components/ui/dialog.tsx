"use client";

import { X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";
import {
  getDialogStackVersion,
  isTopDialog,
  popDialog,
  pushDialog,
  subscribeDialogStack,
  updateDialogClose,
} from "./dialog-stack";

type DialogPlacement = "center" | "bottom" | "side";

const placementClass: Record<DialogPlacement, string> = {
  center: "items-center justify-center p-4 sm:p-6",
  bottom: "items-end justify-center sm:items-center sm:p-6",
  side: "items-stretch justify-end",
};

const panelClass: Record<DialogPlacement, string> = {
  center: "w-full max-w-lg rounded-[24px] animate-in fade-in zoom-in-95 duration-200",
  bottom:
    "max-h-[88dvh] w-full max-w-lg rounded-t-[26px] sm:rounded-[24px] animate-in fade-in slide-in-from-bottom-6 duration-200",
  side: "h-full w-full max-w-md rounded-none animate-in fade-in slide-in-from-right-6 duration-200",
};

/** 处理focusables。 */
function focusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.getClientRects().length > 0);
}

/** UI 组件：渲染弹窗与底部抽屉（支持点击蒙层关闭、下滑拖拽关闭、body 锁滚、44px 关闭热区与无障碍焦点捕获）。 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  placement = "center",
  testId,
  preventBackdropClose = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  placement?: DialogPlacement;
  testId?: string;
  /** 仅在不可逆破坏性确认框或有未保存表单时开启，默认允许点击蒙层自然关闭 */
  preventBackdropClose?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);
  const dialogId = useId().replace(/[:]/g, "");
  const titleId = `dialog-title-${dialogId}`;
  const descriptionId = description ? `dialog-desc-${dialogId}` : undefined;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);
  // 订阅栈版本，让下层弹层在顶层变化时立即更新 inert/aria-hidden。
  useSyncExternalStore(subscribeDialogStack, getDialogStackVersion, () => 0);
  const top = isTopDialog(dialogId);

  useEffect(() => {
    onCloseRef.current = onClose;
    updateDialogClose(dialogId, onClose);
  }, [dialogId, onClose]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !mounted) return;
    setDragY(0);
    triggerRef.current = document.activeElement;
    pushDialog(dialogId, onCloseRef.current);

    const panel = panelRef.current;
    const autofocus = panel?.querySelector<HTMLElement>("[data-autofocus]");
    const first = autofocus ?? (panel ? focusables(panel)[0] : null) ?? panel;
    const focusTimer = window.setTimeout(() => {
      if (isTopDialog(dialogId)) first?.focus();
    }, 30);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopDialog(dialogId)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = focusables(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && active === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      const { wasTop } = popDialog(dialogId);
      if (!wasTop) return;
      // 父层仍存在时把焦点交还给新的顶层；否则回到触发点。
      const nextTop = document.querySelector<HTMLElement>('[data-dialog-top="true"]');
      if (nextTop) {
        const target =
          nextTop.querySelector<HTMLElement>("[data-autofocus]") ??
          focusables(nextTop)[0] ??
          nextTop;
        target.focus();
        return;
      }
      const trigger = triggerRef.current;
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
        return;
      }
      const fallback =
        document.querySelector<HTMLElement>("[data-focus-fallback]") ??
        document.querySelector<HTMLElement>("h1");
      fallback?.focus();
    };
  }, [open, mounted, dialogId]);

  if (!mounted || !open) return null;

  const isBottomSheet = placement === "bottom";

  /** 记录移动端底部抽屉手柄下拉关闭手势的起始纵坐标。 */
  function handleHandleTouchStart(event: React.TouchEvent) {
    if (!isBottomSheet || preventBackdropClose || event.touches.length !== 1) return;
    dragStartYRef.current = event.touches[0].clientY;
  }

  /** 实时计算下拉位移并驱动底部抽屉跟随手指平滑下滑。 */
  function handleHandleTouchMove(event: React.TouchEvent) {
    if (dragStartYRef.current === null || event.touches.length !== 1) return;
    const dy = Math.max(0, event.touches[0].clientY - dragStartYRef.current);
    setDragY(dy);
  }

  /** 松手时判断下拉距离阈值，超过阈值则关闭抽屉，否则平滑回弹。 */
  function handleHandleTouchEnd() {
    if (dragStartYRef.current === null) return;
    const shouldClose = dragY >= 84;
    dragStartYRef.current = null;
    if (shouldClose) {
      setDragY(0);
      onCloseRef.current();
    } else {
      setDragY(0);
    }
  }

  return createPortal(
    <div
      className={cn(
        "fixed inset-x-0 top-0 z-[90] flex bg-slate-950/35 backdrop-blur-[8px] animate-in fade-in duration-150",
        placementClass[placement],
      )}
      style={{ height: "var(--sp-vvh, 100dvh)" }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.stopPropagation();
        if (!preventBackdropClose && isTopDialog(dialogId)) {
          onCloseRef.current();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-hidden={top ? undefined : true}
        inert={!top}
        data-dialog-top={top ? "true" : "false"}
        tabIndex={-1}
        data-testid={testId}
        style={
          dragY > 0
            ? { transform: `translateY(${dragY}px)`, transition: "none" }
            : undefined
        }
        className={cn(
          "liquid-glass-sheet flex min-h-0 flex-col outline-none transition-transform duration-200",
          panelClass[placement],
        )}
      >
        <div
          onTouchStart={handleHandleTouchStart}
          onTouchMove={handleHandleTouchMove}
          onTouchEnd={handleHandleTouchEnd}
          className="shrink-0 border-b border-white/30 px-5 pb-3.5 pt-2.5 dark:border-white/10"
        >
          {isBottomSheet ? (
            <div className="mb-2 flex justify-center sm:hidden" aria-hidden>
              <span className="h-1 w-10 rounded-full bg-fg-subtle/35" />
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 pt-0.5">
              <h2 id={titleId} className="text-[16.5px] font-semibold tracking-tight text-fg">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-0.5 text-[12px] leading-[1.5] text-fg-subtle">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => onCloseRef.current()}
              className="liquid-glass-btn pressable -mr-1.5 -mt-1 inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-full text-fg-muted hover:text-fg"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 pt-3">
          {children}
        </div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-white/30 px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] dark:border-white/10">
            {footer}
          </div>
        ) : (
          <div
            aria-hidden
            className="shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]"
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** UI 组件：渲染侧边抽屉面板界面与交互。 */
export function Drawer(props: Omit<Parameters<typeof Dialog>[0], "placement">) {
  return <Dialog {...props} placement="side" />;
}

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 清晰说明不可逆后果 */
  consequence: string;
  /** 明确动词文案，如「保留本地数据」 */
  keepLabel: string;
  /** 明确动词文案，如「永久清空数据」 */
  destructiveLabel: string;
  onConfirm: () => void | Promise<void>;
  busy?: boolean;
}

/**
 * 不可逆操作拦截弹窗：
 * - 仅用于找不回来的破坏性操作
 * - 禁止点击蒙层关闭，强制明确二次确认
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  consequence,
  keepLabel,
  destructiveLabel,
  onConfirm,
  busy = false,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={consequence}
      preventBackdropClose={true}
    >
      <div className="mt-2 flex flex-col gap-2 sm:flex-row-reverse">
        <button
          type="button"
          disabled={busy}
          onClick={() => void onConfirm()}
          className="pressable inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[14px] bg-rose-600 px-4 text-[14px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
        >
          {busy ? "正在处理..." : destructiveLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="pressable inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[14px] bg-surface-muted px-4 text-[14px] font-medium text-fg hover:bg-surface-muted/80 disabled:opacity-50"
        >
          {keepLabel}
        </button>
      </div>
    </Dialog>
  );
}

interface BottomDrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  preventBackdropClose?: boolean;
  testId?: string;
}

/**
 * 底部抽屉（BottomDrawer）：支持点击蒙层自然关闭与移动端顶部下滑手势关闭。
 */
export function BottomDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  preventBackdropClose = false,
  testId,
}: BottomDrawerProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={subtitle}
      placement="bottom"
      footer={footer}
      preventBackdropClose={preventBackdropClose}
      testId={testId}
    >
      {children}
    </Dialog>
  );
}
