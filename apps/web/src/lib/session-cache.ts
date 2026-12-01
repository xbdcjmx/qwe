"use client";

import { getDb } from "./db";
import type { SessionDetail, SessionSummary } from "./types";

/**
 * 手机离线冷启动的最小缓存：
 * - 最近课堂索引（不含媒体文件本身）；
 * - 已打开过的课堂详情摘要（限制大小，避免把 IndexedDB 当媒体仓库）。
 * 这是“离线可读缓存”，不改变服务端权威数据或离线队列语义。
 */

const SESSIONS_KEY = "cache:sessions:v1";
const DETAIL_PREFIX = "cache:session-detail:";
const MAX_SESSIONS = 40;
const MAX_DETAIL_CHARS = 1_600_000;

export interface CachedSessions {
  sessions: SessionSummary[];
  updatedAt: number;
}

export interface CachedDetail {
  detail: SessionDetail;
  updatedAt: number;
}

/** 写入课堂实录列表cache。 */
export async function writeSessionsCache(sessions: SessionSummary[]): Promise<void> {
  if (sessions.length === 0) return;
  try {
    await getDb().meta.put({
      key: SESSIONS_KEY,
      value: JSON.stringify({ sessions: sessions.slice(0, MAX_SESSIONS), updatedAt: Date.now() }),
    });
  } catch {
    /* IndexedDB 不可用时静默降级为纯在线模式 */
  }
}

/** 读取课堂实录列表cache。 */
export async function readSessionsCache(): Promise<CachedSessions | null> {
  try {
    const row = await getDb().meta.get(SESSIONS_KEY);
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as CachedSessions;
    if (!Array.isArray(parsed.sessions) || typeof parsed.updatedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 写入课堂实录detailcache。 */
export async function writeSessionDetailCache(detail: SessionDetail): Promise<void> {
  try {
    const serialized = JSON.stringify({ detail, updatedAt: Date.now() });
    if (serialized.length > MAX_DETAIL_CHARS) return;
    await getDb().meta.put({ key: `${DETAIL_PREFIX}${detail.session.id}`, value: serialized });
  } catch {
    /* 缓存失败不阻断在线流程 */
  }
}

/** 读取课堂实录detailcache。 */
export async function readSessionDetailCache(sessionId: string): Promise<CachedDetail | null> {
  try {
    const row = await getDb().meta.get(`${DETAIL_PREFIX}${sessionId}`);
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as CachedDetail;
    if (!parsed?.detail?.session || typeof parsed.updatedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 清空课堂实录detailcache。 */
export async function clearSessionDetailCache(sessionId: string): Promise<void> {
  try {
    await getDb().meta.delete(`${DETAIL_PREFIX}${sessionId}`);
  } catch {
    /* ignore */
  }
}