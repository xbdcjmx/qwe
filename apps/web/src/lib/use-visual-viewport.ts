"use client";

import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";

const KEYBOARD_STATE_EVENT = "scholarpulse:keyboard-state";

/** 处理broadcast软键盘状态。 */
function broadcastKeyboardState(open: boolean): void {
  if (typeof window === "undefined") return;
  document.documentElement.dataset.keyboardOpen = open ? "1" : "0";
  window.dispatchEvent(new CustomEvent<boolean>(KEYBOARD_STATE_EVENT, { detail: open }));
}

/** React Hook：管理软键盘打开状态与副作用。 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState<boolean>(() =>
    typeof document !== "undefined" ? document.documentElement.dataset.keyboardOpen === "1" : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    setOpen(document.documentElement.dataset.keyboardOpen === "1");
    const onState = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      setOpen(Boolean(detail));
    };
    window.addEventListener(KEYBOARD_STATE_EVENT, onState);
    return () => window.removeEventListener(KEYBOARD_STATE_EVENT, onState);
  }, []);

  return open;
}

/**
 * 把实际可见视口与软键盘状态写入 CSS 变量/状态事件，供聊天页与编辑区在软键盘展开时精准贴合。
 */
export function useVisualViewportHeight(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    let baselineHeight = Math.max(
      window.innerHeight || 0,
      Math.round(window.visualViewport?.height ?? 0),
    );
    let nativeKeyboardOpen = false;

    const isEditableFocused = () => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName.toLowerCase();
      return tag === "textarea" || tag === "input" || el.getAttribute("contenteditable") === "true";
    };

    const update = () => {
      const viewport = window.visualViewport;
      const height = Math.round(viewport?.height ?? window.innerHeight);
      const offsetTop = Math.round(viewport?.offsetTop ?? 0);
      if (!nativeKeyboardOpen && height > baselineHeight) {
        baselineHeight = height;
      }

      const viewportShrank = baselineHeight - height > 120 && isEditableFocused();
      const keyboardVisible = nativeKeyboardOpen || viewportShrank;
      if (keyboardVisible) {
        root.style.setProperty("--sp-vvh", `${height}px`);
        root.style.setProperty("--sp-vv-offset", `${offsetTop}px`);
      } else {
        root.style.removeProperty("--sp-vvh");
        root.style.removeProperty("--sp-vv-offset");
      }
      broadcastKeyboardState(keyboardVisible);
    };

    const onFocusChange = () => {
      window.setTimeout(update, 40);
    };

    update();
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", () => {
      baselineHeight = 0;
      window.setTimeout(update, 120);
    });
    window.addEventListener("focusin", onFocusChange);
    window.addEventListener("focusout", onFocusChange);

    const listenerHandles: Array<{ remove: () => Promise<void> }> = [];
    if (Capacitor.isNativePlatform()) {
      void Keyboard.addListener("keyboardWillShow", () => {
        nativeKeyboardOpen = true;
        update();
      }).then((h) => listenerHandles.push(h)).catch(() => null);
      void Keyboard.addListener("keyboardDidShow", () => {
        nativeKeyboardOpen = true;
        update();
      }).then((h) => listenerHandles.push(h)).catch(() => null);
      void Keyboard.addListener("keyboardWillHide", () => {
        nativeKeyboardOpen = false;
        update();
      }).then((h) => listenerHandles.push(h)).catch(() => null);
      void Keyboard.addListener("keyboardDidHide", () => {
        nativeKeyboardOpen = false;
        update();
      }).then((h) => listenerHandles.push(h)).catch(() => null);
    }

    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("focusin", onFocusChange);
      window.removeEventListener("focusout", onFocusChange);
      for (const h of listenerHandles) {
        void h.remove().catch(() => null);
      }
      root.style.removeProperty("--sp-vvh");
      root.style.removeProperty("--sp-vv-offset");
      delete root.dataset.keyboardOpen;
    };
  }, []);
}
