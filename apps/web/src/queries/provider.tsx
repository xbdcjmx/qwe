"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ApiError } from "@/lib/api";

/** 判断是否应当重试。 */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (!(error instanceof ApiError)) return failureCount < 1;
  if (error.category === "auth" || error.category === "validation" || error.status === 404) {
    return false;
  }
  if (error.category === "rate") return failureCount < 1;
  if (error.category === "network" || error.category === "server") return failureCount < 2;
  return failureCount < 1;
}

/** 重试delay。 */
function retryDelay(attempt: number, error: unknown): number {
  if (error instanceof ApiError && error.retryAfterSec && error.retryAfterSec > 0) {
    return Math.min(error.retryAfterSec * 1000, 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 8000);
}

/** UI 组件：渲染查询上下文提供器界面与交互。 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            retry: shouldRetry,
            retryDelay,
            refetchOnWindowFocus: false,
          },
          mutations: { retry: 0 },
        },
      }),
  );

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}