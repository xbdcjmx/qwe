"use client";

import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";

import { isNative } from "./device";

/**
 * 统一原生触感反馈（Capacitor Haptics 优先，WebView/手机浏览器自动回退 navigator.vibrate）。
 * 所有调用均采用非阻塞静默容错，绝不影响桌面端或不支持震动的设备。
 */
function fallbackVibrate(pattern: number | number[]) {
  if (typeof navigator === "undefined") return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* 不支持震动时静默忽略 */
  }
}

/** 轻触交互反馈（卡片翻转、标签切换） */
export function hapticTap(): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => fallbackVibrate(10));
    return;
  }
  fallbackVibrate(10);
}

/** 成功喜悦轻震（完成复习、番茄钟打卡、归档/还原成功、保存完成） */
export function hapticSuccess(): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.notification({ type: NotificationType.Success }).catch(() =>
      fallbackVibrate([12, 36, 18]),
    );
    return;
  }
  fallbackVibrate([12, 36, 18]);
}

/** 开始录音确认震动 */
export function hapticStartRecord(): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => fallbackVibrate(22));
    return;
  }
  fallbackVibrate(22);
}

/** 停止录音双脉冲反馈 */
export function hapticStopRecord(): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() =>
      fallbackVibrate([14, 30, 14]),
    );
    return;
  }
  fallbackVibrate([14, 30, 14]);
}

/** 警示/疑问点标注轻震 */
export function hapticWarning(): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.notification({ type: NotificationType.Warning }).catch(() =>
      fallbackVibrate([20, 36, 20]),
    );
    return;
  }
  fallbackVibrate([20, 36, 20]);
}
