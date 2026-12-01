"use client";

import { accountStorageKey } from "@/lib/auth-session";

import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Keyboard } from "@capacitor/keyboard";

import { dispatchHardwareBack } from "./back-navigation";
import { isNative } from "./device";

/**
 * 原生生命周期集中安装：
 * - 返回键只保留一个 App 监听，转交统一的弹层/路由返回入口；
 * - 相机等外部 Activity 的恢复结果缓存后再派发，避免页面晚订阅丢失；
 * - 键盘事件用于诊断与输入滚动，不让原生 resize 与 visualViewport 双重补偿。
 */
let installed = false;

/** 退出原生端app。 */
export async function exitNativeApp(): Promise<void> {
  if (!isNative()) return;
  try {
    await App.exitApp();
  } catch {
    /* 非原生或无退出能力时忽略 */
  }
}

/** 注册安装原生端lifecycle。 */
export function installNativeLifecycle(): () => void {
  if (!isNative() || installed) return () => undefined;
  installed = true;
  let disposed = false;
  const handles: PluginListenerHandle[] = [];

  const add = async (promise: Promise<PluginListenerHandle>) => {
    try {
      const handle = await promise;
      if (disposed) {
        await handle.remove();
        return;
      }
      handles.push(handle);
    } catch {
      /* 插件不可用时不阻断应用启动 */
    }
  };

  void add(
    App.addListener("backButton", () => {
      dispatchHardwareBack();
    }),
  );

  void add(
    App.addListener("appRestoredResult", (result) => {
      try {
        sessionStorage.setItem(accountStorageKey("scholarpulse:last-restored"), JSON.stringify(result));
      } catch {
        /* 存储不可用时仍派发本次事件 */
      }
      window.dispatchEvent(new CustomEvent("scholarpulse:app-restored", { detail: result }));
    }),
  );

  void add(
    App.addListener("appStateChange", ({ isActive }) => {
      window.dispatchEvent(
        new CustomEvent("scholarpulse:app-active", { detail: { isActive } }),
      );
    }),
  );

  void add(
    Keyboard.addListener("keyboardDidShow", (info) => {
      document.documentElement.style.setProperty(
        "--sp-keyboard-height",
        `${info.keyboardHeight}px`,
      );
      window.dispatchEvent(
        new CustomEvent("scholarpulse:keyboard", {
          detail: { open: true, height: info.keyboardHeight },
        }),
      );
      window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement) {
          active.scrollIntoView({ block: "center", behavior: "auto" });
        }
      });
    }),
  );

  void add(
    Keyboard.addListener("keyboardDidHide", () => {
      document.documentElement.style.removeProperty("--sp-keyboard-height");
      window.dispatchEvent(
        new CustomEvent("scholarpulse:keyboard", { detail: { open: false } }),
      );
    }),
  );

  return () => {
    disposed = true;
    installed = false;
    const current = handles.splice(0, handles.length);
    for (const handle of current) {
      void handle.remove();
    }
  };
}

/** 注册安装原生端lifecycleifavailable。 */
export function installNativeLifecycleIfAvailable(): () => void {
  try {
    return installNativeLifecycle();
  } catch {
    return () => undefined;
  }
}