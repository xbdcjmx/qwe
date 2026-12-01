"use client";

import { closeTopDialog } from "@/components/ui/dialog-stack";

/**
 * 返回动作统一入口：
 * 1. 有弹层时只关闭最上层（不跳路由）；
 * 2. 无弹层时派发 back-root，由页面/导航服务决定上一级；
 * 3. 浏览器前进后退语义保持不变；Android 返回键（阶段 4 的原生桥）
 *    与应用内返回按钮都调用同一入口。
 */
export const HARDWARE_BACK_EVENT = "scholarpulse:hardware-back";
export const ROOT_BACK_EVENT = "scholarpulse:back-root";

/** 派发hardware返回导航。 */
export function dispatchHardwareBack(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(HARDWARE_BACK_EVENT));
}

/** 注册安装hardware返回导航handler。 */
export function installHardwareBackHandler(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onBack = () => {
    if (closeTopDialog()) return;
    window.dispatchEvent(new Event(ROOT_BACK_EVENT));
  };
  window.addEventListener(HARDWARE_BACK_EVENT, onBack);
  return () => window.removeEventListener(HARDWARE_BACK_EVENT, onBack);
}