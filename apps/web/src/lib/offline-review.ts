"use client";

import { typedCall } from "./api";
import { getDb, type OfflineFlashcardReview } from "./db";
import { isOnline } from "./device";
import type { FlashcardOut, NoteBlock, SearchHit, SessionDetail } from "./types";

const RECENT_NOTES_CACHE_KEY = "cache:recent-notes:v1";
const FLASHCARDS_CACHE_KEY = "cache:flashcards:v1";
const MAX_RECENT_NOTES = 60;
const MAX_CACHED_FLASHCARDS = 400;

export interface CachedRecentNote {
  note: NoteBlock;
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  courseId?: string | null;
}

export interface CachedRecentNotesSnapshot {
  notes: CachedRecentNote[];
  updatedAt: number;
}

export interface CachedFlashcardsSnapshot {
  cards: FlashcardOut[];
  updatedAt: number;
}

export interface ReviewSyncResult {
  synced: number;
  remaining: number;
  failed: number;
}

/** 判断是否闪卡duenow。 */
export function isFlashcardDueNow(nextReviewAt: string): boolean {
  const ts = Date.parse(nextReviewAt);
  return Number.isFinite(ts) ? ts <= Date.now() : true;
}

/**
 * 写入近期笔记本地离线缓存，供断网时在 `/notes` 直接阅读与本地搜索。
 */
export async function writeRecentNotesCache(notes: CachedRecentNote[]): Promise<void> {
  if (!Array.isArray(notes) || notes.length === 0) return;
  try {
    await getDb().meta.put({
      key: RECENT_NOTES_CACHE_KEY,
      value: JSON.stringify({
        notes: notes.slice(0, MAX_RECENT_NOTES),
        updatedAt: Date.now(),
      }),
    });
  } catch {
    /* IndexedDB 不可用时静默降级 */
  }
}

/** 读取recent笔记列表cache。 */
export async function readRecentNotesCache(): Promise<CachedRecentNotesSnapshot | null> {
  try {
    const row = await getDb().meta.get(RECENT_NOTES_CACHE_KEY);
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as CachedRecentNotesSnapshot;
    if (!Array.isArray(parsed.notes) || typeof parsed.updatedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 断网本地检索：同时扫描近期笔记缓存与已缓存的课堂详情笔记。
 */
export async function searchCachedNotesLocally(
  query: string,
  courseId?: string,
): Promise<SearchHit[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: SearchHit[] = [];
  const seenNoteIds = new Set<string>();

  const pushHit = (
    note: NoteBlock,
    sessionId: string,
    sessionTitle: string,
    courseName: string,
    noteCourseId?: string | null,
  ) => {
    if (seenNoteIds.has(note.id)) return;
    if (courseId && noteCourseId && noteCourseId !== courseId) return;
    const hay = `${note.blockType || ""} ${note.contentMd || ""} ${courseName} ${sessionTitle}`.toLowerCase();
    if (!hay.includes(needle)) return;
    seenNoteIds.add(note.id);
    hits.push({
      noteId: note.id,
      sessionId,
      sessionTitle,
      courseId: noteCourseId ?? "",
      courseName,
      blockType: note.blockType || "text",
      snippet: note.contentMd.slice(0, 220),
      confidenceScore: note.confidenceScore ?? 0.9,
      needsReview: Boolean(note.needsReview),
      createdAt: note.createdAt || new Date().toISOString(),
    });
  };

  try {
    const recent = await readRecentNotesCache();
    if (recent) {
      for (const item of recent.notes) {
        pushHit(item.note, item.sessionId, item.sessionTitle, item.courseName, item.courseId);
      }
    }

    const metaRows = await getDb().meta.toArray();
    for (const row of metaRows) {
      if (!row.key.startsWith("cache:session-detail:")) continue;
      try {
        const parsed = JSON.parse(row.value) as { detail?: SessionDetail };
        const detail = parsed?.detail;
        if (!detail?.session || !Array.isArray(detail.noteBlocks)) continue;
        for (const block of detail.noteBlocks) {
          pushHit(
            block,
            detail.session.id,
            detail.session.title,
            detail.session.courseName,
            detail.session.courseId,
          );
        }
      } catch {
        /* ignore malformed cache */
      }
    }
  } catch {
    /* ignore */
  }

  return hits.slice(0, 30);
}

/**
 * 写入本地闪卡缓存（合并现有卡片，保留待同步离线评分的最新本地状态）。
 */
export async function writeFlashcardsCache(incoming: FlashcardOut[]): Promise<void> {
  if (!Array.isArray(incoming)) return;
  try {
    const db = getDb();
    const pendingReviews = await db.reviewQueue.where("status").equals("pending").toArray();
    const pendingCardIds = new Set(pendingReviews.map((r) => r.cardId));

    const existing = await readFlashcardsCache();
    const merged = new Map<string, FlashcardOut>();
    for (const card of existing?.cards ?? []) {
      merged.set(card.id, card);
    }
    for (const card of incoming) {
      // 若该卡有尚未同步的本地离线评分，不让旧的服务端状态覆盖本地最新间隔
      if (pendingCardIds.has(card.id) && merged.has(card.id)) {
        continue;
      }
      merged.set(card.id, card);
    }

    await db.meta.put({
      key: FLASHCARDS_CACHE_KEY,
      value: JSON.stringify({
        cards: Array.from(merged.values()).slice(0, MAX_CACHED_FLASHCARDS),
        updatedAt: Date.now(),
      }),
    });
  } catch {
    /* ignore */
  }
}

/** 读取闪卡列表cache。 */
export async function readFlashcardsCache(options?: {
  dueOnly?: boolean;
  courseId?: string | null;
}): Promise<CachedFlashcardsSnapshot | null> {
  try {
    const row = await getDb().meta.get(FLASHCARDS_CACHE_KEY);
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as CachedFlashcardsSnapshot;
    if (!Array.isArray(parsed.cards) || typeof parsed.updatedAt !== "number") return null;
    let list = parsed.cards;
    if (options?.courseId && options.courseId !== "all") {
      list = list.filter((c) => (c.courseId || "general") === options.courseId);
    }
    if (options?.dueOnly) {
      list = list.filter((c) => isFlashcardDueNow(c.nextReviewAt));
    }
    return { cards: list, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

/**
 * 端侧乐观 SM-2 调度计算，与服务端间隔复习规则保持一致。
 */
export function applyLocalSm2Review(card: FlashcardOut, quality: number): FlashcardOut {
  const q = Math.max(0, Math.min(5, Math.round(quality)));
  let ease = Number.isFinite(card.easeFactor) ? card.easeFactor : 2.5;
  let reps = Number.isFinite(card.repetitions) ? card.repetitions : 0;
  let interval = Number.isFinite(card.intervalDays) ? card.intervalDays : 0;

  if (q < 3) {
    reps = 0;
    interval = 1;
  } else {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 6;
    else interval = Math.max(1, Math.round(interval * ease));
    reps += 1;
  }
  ease = Math.max(1.3, Number((ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
  const now = new Date();
  const next = new Date(now.getTime() + interval * 24 * 60 * 60 * 1000);

  return {
    ...card,
    easeFactor: ease,
    repetitions: reps,
    intervalDays: interval,
    lastReviewedAt: now.toISOString(),
    nextReviewAt: next.toISOString(),
  };
}

/**
 * 断网时将闪卡评分入队并立即更新本地缓存进度，联网后自动同步至后端。
 */
export async function queueOfflineFlashcardReview(
  card: FlashcardOut,
  quality: number,
): Promise<{ updatedCard: FlashcardOut; pendingCount: number }> {
  const db = getDb();
  const updatedCard = applyLocalSm2Review(card, quality);
  const now = Date.now();
  const item: OfflineFlashcardReview = {
    idempotencyKey:
      typeof crypto !== "undefined" && crypto.randomUUID
        ? `offline-rev-${crypto.randomUUID()}`
        : `offline-rev-${card.id}-${now}`,
    cardId: card.id,
    quality,
    reviewedAt: now,
    status: "pending",
  };
  await db.reviewQueue.add(item);

  // 同步更新本地闪卡缓存中的下次复习时间
  const existing = await readFlashcardsCache();
  const map = new Map<string, FlashcardOut>();
  for (const c of existing?.cards ?? []) map.set(c.id, c);
  map.set(updatedCard.id, updatedCard);
  await db.meta.put({
    key: FLASHCARDS_CACHE_KEY,
    value: JSON.stringify({
      cards: Array.from(map.values()).slice(0, MAX_CACHED_FLASHCARDS),
      updatedAt: now,
    }),
  });

  const pendingCount = await getPendingReviewCount();
  return { updatedCard, pendingCount };
}

/** 获取pending复习页统计数量。 */
export async function getPendingReviewCount(): Promise<number> {
  try {
    return await getDb().reviewQueue.where("status").equals("pending").count();
  } catch {
    return 0;
  }
}

let inflightSync: Promise<ReviewSyncResult> | null = null;

/**
 * 联网后按时间顺序重放所有离线闪卡评分，幂等同步至 `/flashcards/{id}/review`。
 */
export async function syncOfflineFlashcardReviews(): Promise<ReviewSyncResult> {
  if (inflightSync) return inflightSync;
  inflightSync = (async () => {
    let synced = 0;
    let failed = 0;
    try {
      const db = getDb();
      const pending = await db.reviewQueue
        .where("status")
        .equals("pending")
        .sortBy("reviewedAt");

      if (pending.length === 0) {
        return { synced: 0, remaining: 0, failed: 0 };
      }

      const updatedCards: FlashcardOut[] = [];
      for (const record of pending) {
        if (!isOnline()) break;
        try {
          const serverCard = await typedCall<FlashcardOut>(
            `/flashcards/${encodeURIComponent(record.cardId)}/review`,
            {
              method: "POST",
              body: JSON.stringify({ quality: record.quality }),
              headers: { "Idempotency-Key": record.idempotencyKey },
            },
          );
          if (record.id !== undefined) {
            await db.reviewQueue.delete(record.id);
          }
          if (serverCard?.id) updatedCards.push(serverCard);
          synced += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "网络不可达";
          failed += 1;
          // 遇到网络错误立即停止等待下次联网重试
          if (!isOnline() || /network|fetch|timeout|连接|离线/i.test(msg)) {
            break;
          }
          if (record.id !== undefined) {
            await db.reviewQueue.update(record.id, { lastError: msg });
          }
        }
      }

      if (updatedCards.length > 0) {
        await writeFlashcardsCache(updatedCards);
      }

      const remaining = await getPendingReviewCount();
      if (synced > 0 && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("scholarpulse:review-synced", {
            detail: { synced, remaining },
          }),
        );
      }
      return { synced, remaining, failed };
    } catch {
      return { synced, remaining: await getPendingReviewCount(), failed };
    } finally {
      inflightSync = null;
    }
  })();
  return inflightSync;
}

let autoSyncInstalled = false;

/** 注册安装离线复习页auto同步。 */
export function installOfflineReviewAutoSync(): () => void {
  if (typeof window === "undefined" || autoSyncInstalled) return () => undefined;
  autoSyncInstalled = true;

  const triggerSync = () => {
    if (isOnline()) {
      void syncOfflineFlashcardReviews();
    }
  };

  const onAppActive = (event: Event) => {
    if ((event as CustomEvent).detail?.isActive !== false) {
      triggerSync();
    }
  };

  window.addEventListener("online", triggerSync);
  window.addEventListener("scholarpulse:app-active", onAppActive);
  if (isOnline()) triggerSync();

  return () => {
    autoSyncInstalled = false;
    window.removeEventListener("online", triggerSync);
    window.removeEventListener("scholarpulse:app-active", onAppActive);
  };
}
