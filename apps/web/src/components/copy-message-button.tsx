"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

/** 复制text。 */
async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Older mobile WebViews can still copy a focused text selection.
    }
  }
  const field = document.createElement("textarea");
  const previousFocus = document.activeElement;
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.appendChild(field);
  try {
    field.focus();
    field.select();
    field.setSelectionRange(0, text.length);
    if (!document.execCommand("copy")) throw new Error("复制失败");
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus();
  }
}

/** UI 组件：渲染复制消息button界面与交互。 */
export function CopyMessageButton({ text, label = "复制消息" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);

  /** 将消息正文复制到剪贴板并切换按钮为已复制状态。 */
  async function handleCopy() {
    clearTimeout(reset.current);
    try {
      await copyText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    reset.current = setTimeout(() => setState("idle"), 2400);
  }

  return (
    <button
      type="button"
      aria-label={label}
      title={state === "copied" ? "已复制" : state === "failed" ? "请长按正文复制" : label}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-subtle transition hover:bg-surface-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() => void handleCopy()}
    >
      {state === "copied" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      <span className="sr-only" aria-live="polite">{state === "copied" ? "已复制" : state === "failed" ? "请长按正文复制" : "复制"}</span>
    </button>
  );
}
