"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { getBackgroundRecorderPlugin } from "@/lib/native-capabilities";

const TOP_TABS = new Set(["/", "/timetable", "/agent", "/settings"]);

const ROUTE_LABEL_MAP: Array<[string, string]> = [
  ["/", "首页"],
  ["/timetable/manage", "课表管理"],
  ["/timetable/systems", "教务导课"],
  ["/timetable", "课表"],
  ["/agent", "AI 助教"],
  ["/settings", "我的"],
  ["/tools", "工具"],
  ["/notes", "笔记"],
  ["/search", "搜索"],
  ["/capture", "录课"],
  ["/meetings", "会议"],
  ["/courseware", "课件"],
  ["/topics", "专题"],
  ["/workspace", "图谱"],
  ["/terms", "词库"],
  ["/review", "复习"],
  ["/flashcards", "闪卡"],
  ["/sprint", "冲刺"],
  ["/homework", "作业"],
  ["/weekly", "周报"],
  ["/reports/compose", "AI 写作"],
  ["/analytics", "统计"],
  ["/report", "统计"],
  ["/archive", "归档"],
];

/** 根据路由路径映射返回用于移动端子页返回按钮的可读中文页面名称。 */
function labelForRoute(url?: string | null): string | null {
  if (!url) return null;
  const path = url.split("?")[0] || "/";
  for (const [prefix, label] of ROUTE_LABEL_MAP) {
    if (prefix === "/") {
      if (path === "/") return label;
    } else if (path === prefix || path.startsWith(`${prefix}/`)) {
      return label;
    }
  }
  return null;
}

/** 剥离 URL 查询串中的来源标记参数 from，得到规范路由路径。 */
function stripFromParam(url: string): string {
  const qIdx = url.indexOf("?");
  if (qIdx < 0) return url;
  const base = url.slice(0, qIdx);
  const params = new URLSearchParams(url.slice(qIdx + 1));
  params.delete("from");
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export interface NavContextValue {
  navigateTo: (target: string) => void;
  switchTab: (tab: "/" | "/timetable" | "/agent" | "/settings") => void;
  goBack: (fallback?: string) => void;
  previousLabel: string | null;
}

const NavContext = createContext<NavContextValue | null>(null);

/** UI 组件：渲染应用导航栈上下文提供器（同步 popstate、动态反推返回按钮文案、避免 ?from= 无限套娃）。 */
export function NavigationStackProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const stackRef = useRef<string[]>([]);
  const [mounted, setMounted] = useState(false);
  const [previousLabel, setPreviousLabel] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 尽早接管安卓小组件与通知栏深链跳转（冷启动主动消费挂起路由 + 监听热启动事件）
  useEffect(() => {
    if (!mounted) return;
    const plugin = getBackgroundRecorderPlugin();
    if (!plugin) return;

    let disposed = false;
    let lastDest = "";
    let lastAt = 0;

    const navigateRoute = (route?: string, sessionId?: string) => {
      if (disposed || !route || !route.startsWith("/")) return;
      const dest =
        sessionId && !route.includes("sessionId=")
          ? `${route}${route.includes("?") ? "&" : "?"}sessionId=${encodeURIComponent(sessionId)}`
          : route;
      const now = Date.now();
      if (dest === lastDest && now - lastAt < 700) return;
      lastDest = dest;
      lastAt = now;
      router.push(dest);
    };

    const consumePending = async () => {
      if (typeof plugin.consumePendingOpenRoute === "function") {
        try {
          const res = await plugin.consumePendingOpenRoute();
          if (res?.route) navigateRoute(res.route, res.sessionId);
        } catch {
          // 忽略低版本桥接不存在
        }
      }
    };

    void consumePending();

    let handle: { remove: () => Promise<void> } | null = null;
    void plugin
      .addListener("openRouteRequested", ({ route, sessionId }) => {
        navigateRoute(route, sessionId);
      })
      .then((h) => {
        if (disposed) void h.remove();
        else handle = h;
      })
      .catch(() => null);

    const onResume = () => {
      if (document.visibilityState === "visible") {
        void consumePending();
      }
    };
    document.addEventListener("visibilitychange", onResume);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onResume);
      if (handle) void handle.remove().catch(() => null);
    };
  }, [mounted, router]);

  const getCurrentUrl = useCallback(() => {
    if (typeof window === "undefined") return pathname;
    return `${window.location.pathname}${window.location.search}`;
  }, [pathname]);

  const recomputePrevLabel = useCallback(() => {
    const stack = stackRef.current;
    if (stack.length > 1) {
      setPreviousLabel(labelForRoute(stack[stack.length - 2]));
      return;
    }
    if (typeof window !== "undefined") {
      const fromParam = new URLSearchParams(window.location.search).get("from");
      if (fromParam && fromParam.startsWith("/")) {
        setPreviousLabel(labelForRoute(fromParam));
        return;
      }
    }
    setPreviousLabel(null);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const currentUrl = getCurrentUrl();
    const stack = stackRef.current;

    if (TOP_TABS.has(pathname)) {
      stackRef.current = [currentUrl];
      setPreviousLabel(null);
      return;
    }

    const existingIdx = stack.lastIndexOf(currentUrl);
    if (existingIdx >= 0 && existingIdx < stack.length - 1) {
      stack.splice(existingIdx + 1);
    } else if (stack.length === 0 || stack[stack.length - 1] !== currentUrl) {
      stack.push(currentUrl);
    }
    recomputePrevLabel();
  }, [pathname, mounted, getCurrentUrl, recomputePrevLabel]);

  // 同步浏览器/系统边缘手势返回（popstate）防止内存栈残留过期路由
  useEffect(() => {
    if (!mounted) return;
    const onPopState = () => {
      const cur = `${window.location.pathname}${window.location.search}`;
      const stack = stackRef.current;
      const idx = stack.lastIndexOf(cur);
      if (idx >= 0) {
        stack.splice(idx + 1);
      } else if (TOP_TABS.has(window.location.pathname)) {
        stackRef.current = [cur];
      }
      recomputePrevLabel();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mounted, recomputePrevLabel]);

  const switchTab = useCallback(
    (tab: "/" | "/timetable" | "/agent" | "/settings") => {
      stackRef.current = [tab];
      setPreviousLabel(null);
      router.replace(tab);
    },
    [router],
  );

  const navigateTo = useCallback(
    (target: string) => {
      const currentClean = stripFromParam(getCurrentUrl());
      const targetClean = stripFromParam(target);
      const sep = targetClean.includes("?") ? "&" : "?";
      const safeFrom = encodeURIComponent(currentClean);
      router.push(`${targetClean}${sep}from=${safeFrom}`);
    },
    [router, getCurrentUrl],
  );

  const goBack = useCallback(
    (fallback = "/") => {
      const stack = stackRef.current;
      // 1. 站内栈有多层时，严格退回上一来源页
      if (stack.length > 1) {
        stack.pop();
        recomputePrevLabel();
        router.back();
        return;
      }

      // 2. 页面被刷新丢失内存栈时，按 ?from= 精准返回来源页
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const fromParam = params.get("from");
        if (
          fromParam &&
          fromParam.startsWith("/") &&
          !fromParam.startsWith("//")
        ) {
          router.replace(fromParam);
          return;
        }
      }

      // 3. 兜底回 fallback
      router.replace(fallback);
    },
    [recomputePrevLabel, router],
  );

  return (
    <NavContext.Provider value={{ navigateTo, switchTab, goBack, previousLabel }}>
      {children}
    </NavContext.Provider>
  );
}

/** React Hook：管理app导航栈状态与副作用。 */
export function useAppNav(): NavContextValue {
  const ctx = useContext(NavContext);
  if (!ctx) {
    return {
      navigateTo: (t) => {
        if (typeof window !== "undefined") window.location.href = t;
      },
      switchTab: (t) => {
        if (typeof window !== "undefined") window.location.href = t;
      },
      goBack: (f = "/") => {
        if (typeof window !== "undefined") {
          if (window.history.length > 1) window.history.back();
          else window.location.href = f;
        }
      },
      previousLabel: null,
    };
  }
  return ctx;
}
