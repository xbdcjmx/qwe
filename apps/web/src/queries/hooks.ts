"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch, typedCall } from "@/lib/api";
import type { ConfigStatus, Course, HealthResponse, SessionSummary } from "@/lib/types";
import { queryKeys } from "./keys";

/** React Hook：管理health查询状态与副作用。 */
export function useHealthQuery() {
  return useQuery({
    queryKey: queryKeys.health(),
    queryFn: ({ signal }) => apiFetch<HealthResponse>("/health", { signal }),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

/** React Hook：管理配置查询状态与副作用。 */
export function useConfigQuery() {
  return useQuery({
    queryKey: queryKeys.config(),
    queryFn: ({ signal }) => apiFetch<ConfigStatus>("/config/status", { signal }),
    staleTime: 15_000,
  });
}

/** React Hook：管理课程列表查询状态与副作用。 */
export function useCoursesQuery() {
  return useQuery({
    queryKey: queryKeys.courses(),
    queryFn: ({ signal }) => typedCall<Course[]>("/courses", { signal }),
    staleTime: 60_000,
  });
}

/** React Hook：管理课堂实录列表查询状态与副作用。 */
export function useSessionsQuery(courseId?: string | null) {
  return useQuery({
    queryKey: queryKeys.sessions(courseId),
    queryFn: ({ signal }) => {
      const suffix = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
      return typedCall<SessionSummary[]>(`/sessions${suffix}`, { signal });
    },
    staleTime: 30_000,
  });
}