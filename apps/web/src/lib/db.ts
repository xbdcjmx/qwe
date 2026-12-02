"use client";

import Dexie, { type Table } from "dexie";
import { getAuthSession } from "./auth-session";

export type QueueKind = "audio" | "snapshot" | "doubt" | "ppt" | "quick-note";
export type OutboxStatus = "pending" | "syncing" | "needs_config" | "retryable" | "terminal";

export interface OutboxItem {
  id?: number;
  idempotencyKey: string;
  sha256: string | null;
  endpoint: string;
  kind: QueueKind;
  sessionId: string;
  payload: Record<string, unknown>;
  blob?: Blob;
  filename?: string;
  status: OutboxStatus;
  attempts: number;
  nextRetryAt?: number;
  claimedAt?: number;
  createdAt: number;
  lastError?: string;
  terminalReason?: string;
}

export interface QueuedUpload {
  id?: number;
  sessionId: string;
  kind: QueueKind;
  createdAt: number;
  blob?: Blob;
  filename?: string;
  payload: Record<string, unknown>;
  retries: number;
  lastError?: string;
}

export interface InkPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface InkStroke {
  points: InkPoint[];
  color: string;
  width: number;
  tool?: "pen" | "highlighter" | "eraser";
  opacity?: number;
}

export interface AnnotationRecord {
  id: string;
  sessionId: string;
  blockId: string;
  snapshotId?: string | null;
  strokes: InkStroke[];
  canvasWidth?: number;
  canvasHeight?: number;
  updatedAt: number;
  syncedAt?: number | null;
}

export interface OfflineFlashcardReview {
  id?: number;
  idempotencyKey: string;
  cardId: string;
  quality: number;
  reviewedAt: number;
  status: "pending" | "failed";
  lastError?: string;
}

export interface EdgeMetricsRecord {
  id: string;
  sessionId: string;
  droppedSilenceSec: number;
  savedBytes: number;
  uploadedBytes: number;
  vadEvents: number;
  blurEvents: number;
  overrideEvents: number;
  updatedAt: number;
}

export interface MetaRecord {
  key: string;
  value: string;
}

export type FreeformPaperStyle = "dots" | "grid" | "lined" | "blank";

export interface FreeformStickyNote {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
}

export interface FreeformBoardRecord {
  id: string;
  title: string;
  courseId?: string | null;
  courseName?: string | null;
  paperStyle: FreeformPaperStyle;
  strokes: InkStroke[];
  stickyNotes: FreeformStickyNote[];
  viewport?: { x: number; y: number; zoom: number };
  createdAt: number;
  updatedAt: number;
}

/** 处理endpointkind。 */
function endpointForKind(kind: QueueKind, sessionId: string): string {
  switch (kind) {
    case "audio":
      return `/sessions/${sessionId}/audio-chunk`;
    case "snapshot":
      return `/sessions/${sessionId}/snapshot`;
    case "doubt":
      return `/sessions/${sessionId}/doubt-marker`;
    case "quick-note":
      return `/sessions/${sessionId}/quick-note`;
    default:
      return `/sessions/${sessionId}/ppt-upload`;
  }
}

class ScholarPulseDB extends Dexie {
  queue!: Table<OutboxItem, number>;
  annotations!: Table<AnnotationRecord, string>;
  edgeMetrics!: Table<EdgeMetricsRecord, string>;
  meta!: Table<MetaRecord, string>;
  reviewQueue!: Table<OfflineFlashcardReview, number>;
  freeformBoards!: Table<FreeformBoardRecord, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      queue: "++id, sessionId, kind, createdAt",
      annotations: "id, sessionId, blockId",
    });
    this.version(2)
      .stores({
        queue:
          "++id, &idempotencyKey, sessionId, kind, status, createdAt, nextRetryAt",
        annotations: "id, sessionId, blockId",
        edgeMetrics: "id, sessionId, updatedAt",
        meta: "key",
      })
      .upgrade((transaction) =>
        transaction
          .table("queue")
          .toCollection()
          .modify((raw: Partial<OutboxItem> & Partial<QueuedUpload>) => {
            const kind = (raw.kind ?? "audio") as QueueKind;
            const legacyId = raw.id ?? 0;
            raw.idempotencyKey = raw.idempotencyKey || `legacy-${legacyId}`;
            raw.sha256 = raw.sha256 ?? null;
            raw.endpoint = raw.endpoint || endpointForKind(kind, String(raw.sessionId ?? ""));
            raw.status = raw.status ?? "pending";
            raw.attempts = raw.attempts ?? raw.retries ?? 0;
            raw.createdAt = raw.createdAt ?? Date.now();
            delete (raw as { retries?: number }).retries;
          }),
      );
    this.version(3)
      .stores({
        queue:
          "++id, &idempotencyKey, sessionId, kind, status, createdAt, nextRetryAt, claimedAt",
        annotations: "id, sessionId, blockId",
        edgeMetrics: "id, sessionId, updatedAt",
        meta: "key",
      })
      .upgrade((transaction) =>
        transaction
          .table("queue")
          .toCollection()
          .modify((raw: Partial<OutboxItem>) => {
            if (!raw.status) {
              raw.status = "pending";
            } else if ((raw.status as string) === "failed") {
              raw.status = raw.terminalReason ? "terminal" : "retryable";
            }
            if (raw.status === "syncing") {
              raw.claimedAt = raw.claimedAt ?? Date.now();
            }
            raw.attempts = raw.attempts ?? 0;
            raw.createdAt = raw.createdAt ?? Date.now();
          }),
      );
    this.version(4).stores({
      queue:
        "++id, &idempotencyKey, sessionId, kind, status, createdAt, nextRetryAt, claimedAt",
      annotations: "id, sessionId, blockId",
      edgeMetrics: "id, sessionId, updatedAt",
      meta: "key",
      reviewQueue: "++id, &idempotencyKey, cardId, reviewedAt, status",
    });
    this.version(5).stores({
      queue:
        "++id, &idempotencyKey, sessionId, kind, status, createdAt, nextRetryAt, claimedAt",
      annotations: "id, sessionId, blockId",
      edgeMetrics: "id, sessionId, updatedAt",
      meta: "key",
      reviewQueue: "++id, &idempotencyKey, cardId, reviewedAt, status",
      freeformBoards: "id, courseId, updatedAt, createdAt",
    });
  }
}

let instance: ScholarPulseDB | null = null;

/** 处理databasename。 */
function databaseName(): string {
  const accountId = getAuthSession()?.account?.id;
  return accountId ? `scholarpulse-account-${accountId}` : "scholarpulse";
}

/** 获取本地数据库。 */
export function getDb(): ScholarPulseDB {
  if (typeof window === "undefined") {
    throw new Error("IndexedDB is unavailable during server rendering.");
  }
  const name = databaseName();
  if (instance?.name !== name) {
    instance?.close();
    instance = new ScholarPulseDB(name);
  }
  return instance;
}

/** 删除账号本地数据库。 */
export async function deleteAccountDb(): Promise<void> {
  if (!getAuthSession()) return;
  const name = databaseName();
  instance?.close();
  instance = null;
  await Dexie.delete(name);
}

/** 处理endpoint待传队列。 */
export function endpointForOutbox(kind: QueueKind, sessionId: string): string {
  return endpointForKind(kind, sessionId);
}
