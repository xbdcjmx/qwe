"use client";

import React from "react";

export interface ProviderIconProps {
  presetId: string;
  size?: number;
  variant?: "brand" | "mono";
  className?: string;
}

const KNOWN_ICONS = new Set([
  "deepseek",
  "openai",
  "zhipu",
  "kimi",
  "dashscope",
  "xiaomi",
  "minimax",
  "volcengine",
  "claude",
  "gemini",
  "grok",
  "openrouter",
  "siliconflow",
  "opencode",
  "ollama",
]);

/** 规范化preset。 */
function normalizePreset(raw: string): string {
  const id = (raw || "custom").toLowerCase();
  if (id === "deepseek-official") return "deepseek";
  if (id === "dashscope-official") return "dashscope";
  if (id === "ollama-local") return "ollama";
  return id;
}

/**
 * Renders official local SVG brand icons sourced from @lobehub/icons-static-svg
 * saved under /icons/providers/, falling back cleanly for custom providers.
 */
/** UI 组件：渲染上下文提供器brand图标界面与交互。 */
export function ProviderBrandIcon({
  presetId,
  size = 22,
  variant = "brand",
  className = "",
}: ProviderIconProps) {
  const norm = normalizePreset(presetId);

  if (KNOWN_ICONS.has(norm)) {
    const suffix = variant === "mono" ? "-mono.svg" : ".svg";
    return (
      <img
        src={`/icons/providers/${norm}${suffix}`}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={`shrink-0 object-contain ${variant === "mono" ? "dark:invert" : ""} ${className}`}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect
        x="4"
        y="4"
        width="16"
        height="16"
        rx="5"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M9 12h6M12 9v6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

