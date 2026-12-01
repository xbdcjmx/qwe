"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  THEME_STORAGE_KEY,
  applyTheme,
  getStoredTheme,
  setStoredTheme,
  watchSystemTheme,
  type ThemeMode,
} from "@/lib/theme";

export interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: "light" | "dark";
  hydrated: boolean;
  storageAvailable: boolean;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** 判断是否浅/深色主题mode。 */
function isThemeMode(value: string): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

/** 同步浅/深色主题颜色meta。 */
function syncThemeColorMeta(resolved: "light" | "dark") {
  if (typeof document === "undefined") return;
  const color = resolved === "dark" ? "#0B0F1A" : "#F4F6FB";
  let meta = document.querySelector('meta[name="theme-color"]:not([media])');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", color);
}

/** UI 组件：渲染浅/深色主题上下文提供器界面与交互。 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");
  const [hydrated, setHydrated] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);

  useEffect(() => {
    let available = true;
    try {
      const probe = "__scholarpulse_theme_probe__";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
    } catch {
      available = false;
    }
    setStorageAvailable(available);

    const stored = getStoredTheme();
    setModeState(stored);
    const nextResolved = applyTheme(stored);
    setResolvedTheme(nextResolved);
    syncThemeColorMeta(nextResolved);
    document.documentElement.dataset.themeMode = stored;
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      // 其他标签页执行 removeItem / localStorage.clear() 后回到系统模式。
      if (event.newValue === null) {
        setModeState("system");
        const nextResolved = applyTheme("system");
        setResolvedTheme(nextResolved);
        syncThemeColorMeta(nextResolved);
        document.documentElement.dataset.themeMode = "system";
        return;
      }
      if (!isThemeMode(event.newValue)) return;
      setModeState(event.newValue);
      const nextResolved = applyTheme(event.newValue);
      setResolvedTheme(nextResolved);
      syncThemeColorMeta(nextResolved);
      document.documentElement.dataset.themeMode = event.newValue;
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated || mode !== "system") return;
    const initialResolved = applyTheme("system");
    setResolvedTheme(initialResolved);
    syncThemeColorMeta(initialResolved);
    return watchSystemTheme(() => {
      const nextResolved = applyTheme("system");
      setResolvedTheme(nextResolved);
      syncThemeColorMeta(nextResolved);
    });
  }, [hydrated, mode]);

  const setMode = useCallback((next: ThemeMode) => {
    if (!isThemeMode(next)) return;
    setModeState(next);
    const nextResolved = applyTheme(next);
    setResolvedTheme(nextResolved);
    syncThemeColorMeta(nextResolved);
    document.documentElement.dataset.themeMode = next;
    const stored = setStoredTheme(next);
    setStorageAvailable(stored);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, resolvedTheme, hydrated, storageAvailable, setMode }),
    [mode, resolvedTheme, hydrated, storageAvailable, setMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** React Hook：管理浅/深色主题状态与副作用。 */
export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used inside ThemeProvider");
  }
  return value;
}