"use client";

export type ThemeMode = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "scholarpulse-theme";

/** 获取stored浅/深色主题。 */
export function getStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    /* private mode or storage disabled */
  }
  return "system";
}

/** 处理systemprefers暗黑模式。 */
export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** 解析定位浅/深色主题。 */
export function resolveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

/** 应用浅/深色主题。 */
export function applyTheme(mode: ThemeMode): "light" | "dark" {
  const resolved = resolveTheme(mode);
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.dataset.theme = resolved;
  }
  return resolved;
}

/** 设置stored浅/深色主题。 */
export function setStoredTheme(mode: ThemeMode): boolean {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    return true;
  } catch {
    // 存储不可用时由调用方明确降级；不能吞掉错误后仍宣称保存成功。
    return false;
  }
}

/** 清空stored浅/深色主题。 */
export function clearStoredTheme(): boolean {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** 监听变化system浅/深色主题。 */
export function watchSystemTheme(onChange: (resolved: "light" | "dark") => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const listener = () => onChange(media.matches ? "dark" : "light");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}