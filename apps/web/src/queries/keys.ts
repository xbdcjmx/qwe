export const queryKeys = {
  health: () => ["health"] as const,
  config: () => ["config"] as const,
  courses: () => ["courses"] as const,
  sessions: (courseId?: string | null) => ["sessions", courseId ?? "all"] as const,
  sessionDetail: (sessionId: string) => ["session", sessionId, "detail"] as const,
  flashcards: (scope: string) => ["flashcards", scope] as const,
  graph: () => ["graph"] as const,
  analytics: () => ["analytics"] as const,
};