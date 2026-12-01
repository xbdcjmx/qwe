"use client";

import { Monitor, Moon, Sun } from "lucide-react";

import { useTheme } from "@/providers/theme-provider";
import type { ThemeMode } from "@/lib/theme";
import { cn } from "@/lib/utils";

const options: Array<{ mode: ThemeMode; label: string; icon: typeof Sun }> = [
  { mode: "light", label: "浅色", icon: Sun },
  { mode: "dark", label: "深色", icon: Moon },
  { mode: "system", label: "跟随系统", icon: Monitor },
];

/** UI 组件：渲染浅/深色主题切换界面与交互。 */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { mode, hydrated, setMode, storageAvailable } = useTheme();

  return (
    <div
      role="group"
      aria-label="主题"
      data-testid="theme-toggle"
      data-theme-mode={hydrated ? mode : "system"}
      title={storageAvailable ? "主题" : "存储不可用：本次选择仅在当前会话有效"}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg border border-stroke bg-surface p-0.5",
      )}
    >
      {options.map((option) => {
        const Icon = option.icon;
        const active = hydrated && mode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            aria-label={option.label}
            aria-pressed={active}
            title={option.label}
            data-testid={`theme-${option.mode}`}
            onClick={() => setMode(option.mode)}
            className={cn(
              "inline-flex items-center justify-center rounded-md transition-colors duration-150",
              compact ? "h-7 w-7" : "h-9 w-9",
              active ? "bg-primary text-primary-on shadow-xs" : "text-fg-muted hover:bg-surface-muted hover:text-fg",
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}