/**
 * Shared session deep-link builder.
 *
 * Web keeps the dynamic route `/session/{id}`. The static export
 * (`CAPACITOR_BUILD=1`, indicated by NEXT_PUBLIC_STATIC_EXPORT=1) can only
 * open runtime-created ids through `/session?id=...`.
 */

export interface SessionLinkOptions {
  noteId?: string | null;
  t?: number | null;
  ppt?: number | null;
}

/** 判断是否static导出。 */
export function isStaticExport(): boolean {
  return process.env.NEXT_PUBLIC_STATIC_EXPORT === "1";
}

/** 构建课堂实录link。 */
export function buildSessionLink(
  sessionId: string,
  options: SessionLinkOptions = {},
): string {
  const params = new URLSearchParams();
  const staticMode = isStaticExport();
  if (staticMode) params.set("id", sessionId);
  if (options.noteId) params.set("noteId", options.noteId);
  if (options.t !== null && options.t !== undefined && Number.isFinite(options.t)) {
    params.set("t", String(Math.max(0, Math.round(options.t))));
  }
  if (options.ppt !== null && options.ppt !== undefined && Number.isFinite(options.ppt)) {
    params.set("ppt", String(Math.max(1, Math.round(options.ppt))));
  }
  const query = params.toString();
  if (staticMode) return query ? `/session?${query}` : "/session";
  const base = `/session/${encodeURIComponent(sessionId)}`;
  return query ? `${base}?${query}` : base;
}

/** 解析课堂实录link。 */
export function parseSessionLink(search: string): {
  sessionId: string | null;
  noteId: string | null;
  t: number | null;
  ppt: number | null;
} {
  const params = new URLSearchParams(search);
  const rawT = params.get("t");
  const rawPpt = params.get("ppt");
  const t = rawT !== null && Number.isFinite(Number(rawT)) ? Math.max(0, Number(rawT)) : null;
  const ppt =
    rawPpt !== null && Number.isFinite(Number(rawPpt))
      ? Math.max(1, Math.round(Number(rawPpt)))
      : null;
  return {
    sessionId: params.get("id"),
    noteId: params.get("noteId"),
    t,
    ppt,
  };
}