"use client";

/**
 * 全局模态栈：滚动锁、背景 inert、顶层判定和关闭回调都由这里统一维护。
 * 页面不再各自保存 previousInert / body overflow，避免父层先卸载时解除仍开子层的锁。
 */

export interface PushDialogOptions {
  /**
   * 是否对 `[data-app-root]` 施加 `inert` 与页面锁滚。
   * 仅通过 `createPortal(..., document.body)` 渲染在 `[data-app-root]` 外部的模态框可设为 `true`（默认）；
   * 渲染在页面组件树内部的悬浮菜单或非 Portal 抽屉必须设为 `false`，避免把自身一同置为 `inert` 导致无法点击。
   */
  inertAppRoot?: boolean;
}

interface DialogEntry {
  id: string;
  onClose: () => void;
  inertAppRoot: boolean;
}

const stack: DialogEntry[] = [];
let listeners = new Set<() => void>();
let version = 0;
let pageLocked = false;
let previousOverflow = "";
let appRootPreviousInert: boolean | null = null;

/** 通知notify。 */
function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** 处理lock页面。 */
function lockPage(): void {
  if (typeof document === "undefined" || pageLocked) return;
  pageLocked = true;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  const appRoot = document.querySelector<HTMLElement>("[data-app-root]");
  if (appRoot) {
    appRootPreviousInert = appRoot.inert;
    appRoot.inert = true;
  }
}

/** 处理unlock页面。 */
function unlockPage(): void {
  if (typeof document === "undefined" || !pageLocked) return;
  pageLocked = false;
  document.body.style.overflow = previousOverflow;
  const appRoot = document.querySelector<HTMLElement>("[data-app-root]");
  if (appRoot) {
    appRoot.inert = appRootPreviousInert ?? false;
  }
  appRootPreviousInert = null;
}

/** 根据当前栈中是否存在外部模态层同步页面锁状态。 */
function syncPageLock(): void {
  const needsLock = stack.some((entry) => entry.inertAppRoot);
  if (needsLock) {
    lockPage();
  } else {
    unlockPage();
  }
}

/** 推送弹窗。 */
export function pushDialog(id: string, onClose: () => void, options?: PushDialogOptions): void {
  const existing = stack.findIndex((entry) => entry.id === id);
  if (existing >= 0) stack.splice(existing, 1);
  const inertAppRoot = options?.inertAppRoot ?? true;
  stack.push({ id, onClose, inertAppRoot });
  syncPageLock();
  notify();
}

/** 更新弹窗关闭。 */
export function updateDialogClose(id: string, onClose: () => void): void {
  const entry = stack.find((item) => item.id === id);
  if (entry) entry.onClose = onClose;
}

/** 处理pop弹窗。 */
export function popDialog(id: string): { removed: boolean; wasTop: boolean } {
  const index = stack.findIndex((entry) => entry.id === id);
  if (index < 0) return { removed: false, wasTop: false };
  const wasTop = index === stack.length - 1;
  stack.splice(index, 1);
  syncPageLock();
  notify();
  return { removed: true, wasTop };
}

/** 判断是否top弹窗。 */
export function isTopDialog(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1]?.id === id;
}

/** 关闭top弹窗。 */
export function closeTopDialog(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.onClose();
  return true;
}

/** 处理弹窗depth。 */
export function dialogDepth(): number {
  return stack.length;
}

/** 订阅弹窗stack。 */
export function subscribeDialogStack(listener: () => void): () => void {
  listeners = new Set(listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 获取弹窗stackversion。 */
export function getDialogStackVersion(): number {
  return version;
}