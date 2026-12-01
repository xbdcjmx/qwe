"use client";

import { ApiError, typedCallRaw, toApiError } from "./api";
import {
  endpointForOutbox,
  getDb,
  type OutboxItem,
  type OutboxStatus,
  type QueueKind,
} from "./db";

export type { OutboxStatus };
export type OutboxKind = QueueKind;

const ALLOWED_BLOB_TYPES = [/^audio\//, /^image\//, /^application\/pdf$/];
const NETWORK_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];
const SERVER_BACKOFF_MS = [2000, 4000, 8000, 16000, 30000];
const MAX_RETRY_ATTEMPTS = 7;
const RATE_LIMIT_CEILING_MS = 300000;
const CIRCUIT_PAUSE_MS = 60000;
const SYNCING_RECLAIM_MS = 120000;

const PARKED_CODES = new Set([
  "INVALID_MEDIA_FORMAT",
  "CITATION_GROUNDING_FAILED",
  "IDEMPOTENCY_CONFLICT",
  "IDEMPOTENCY_KEY_CONFLICT",
  "VALIDATION_ERROR",
  "VALIDATION_FAILED",
  "JOB_NOT_RETRYABLE",
]);

export interface EnqueueInput {
  sessionId: string;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  blob?: Blob | null;
  filename?: string;
  endpoint?: string;
}

export interface EnqueueResult {
  status: "queued" | "duplicate" | "invalid_media" | "storage_unavailable";
  itemId?: number;
  fingerprintAvailable: boolean;
}

export interface QueueSnapshot {
  pending: number;
  retryable: number;
  needsConfig: number;
  terminal: number;
  failed: number;
  syncing: boolean;
  online: boolean;
}

export interface OutboxFailure {
  idempotencyKey: string;
  errorCode: string;
  status: number;
  message: string;
  terminalReason?: string;
}

export interface OutboxFailureInfo {
  idempotencyKey: string;
  errorCode: string;
  message: string;
  terminalReason?: string;
}

/** 处理status错误code。 */
function statusForErrorCode(errorCode: string): number {
  switch (errorCode) {
    case "INVALID_MEDIA_FORMAT":
      return 415;
    case "CITATION_GROUNDING_FAILED":
    case "VALIDATION_ERROR":
    case "VALIDATION_FAILED":
      return 422;
    case "IDEMPOTENCY_CONFLICT":
      return 409;
    default:
      return 0;
  }
}

/** 获取faileditems。 */
export async function getFailedItems(): Promise<OutboxFailureInfo[]> {
  try {
    const db = getDb();
    const items = await db.queue.where("status").equals("terminal").toArray();
    return items
      .filter((item) => Boolean(item.terminalReason))
      .map((item) => ({
        idempotencyKey: item.idempotencyKey,
        errorCode: item.terminalReason ?? "RETRY_EXHAUSTED",
        message: item.lastError ?? "需人工处理。",
        terminalReason: item.terminalReason,
      }));
  } catch {
    return [];
  }
}

/** 处理statusfailure。 */
export function statusForFailure(errorCode: string): number {
  return statusForErrorCode(errorCode);
}

export interface QueueSyncResult {
  synced: number;
  remaining: number;
  errors: string[];
  failures: OutboxFailure[];
}

type Listener = (snapshot: QueueSnapshot) => void;

const listeners = new Set<Listener>();
let listenersReady = false;
let inflight: Promise<QueueSyncResult> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** 处理arm重试timer。 */
function armRetryTimer(delayMs: number): void {
  if (typeof window === "undefined") return;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void syncOutbox();
  }, Math.max(50, delayMs));
}

/** 判断是否online。 */
function isOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine;
}

/** 通知notify。 */
function notify(): void {
  void getQueueSnapshot().then((snapshot) => {
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        /* listener failures must not break the queue */
      }
    }
  });
}

/** 确保初始化listeners。 */
function ensureListeners(): void {
  if (listenersReady || typeof window === "undefined") return;
  listenersReady = true;
  window.addEventListener("online", () => {
    notify();
    void syncOutbox();
  });
  window.addEventListener("offline", () => notify());
}

/** 监听事件待传队列change。 */
export function onOutboxChange(listener: Listener): () => void {
  ensureListeners();
  listeners.add(listener);
  void getQueueSnapshot().then((snapshot) => {
    try {
      listener(snapshot);
    } catch {
      /* ignore */
    }
  });
  return () => listeners.delete(listener);
}

/** 获取离线队列板书抓拍。 */
export async function getQueueSnapshot(): Promise<QueueSnapshot> {
  try {
    const db = getDb();
    const items = await db.queue.toArray();
    const pending = items.filter((item) => item.status === "pending").length;
    const retryable = items.filter((item) => item.status === "retryable").length;
    const needsConfig = items.filter((item) => item.status === "needs_config").length;
    const terminal = items.filter((item) => item.status === "terminal").length;
    return {
      pending,
      retryable,
      needsConfig,
      terminal,
      failed: retryable + needsConfig + terminal,
      syncing: items.some(
        (item) =>
          item.status === "syncing" &&
          Date.now() - (item.claimedAt ?? 0) < SYNCING_RECLAIM_MS,
      ),
      online: isOnline(),
    };
  } catch {
    return {
      pending: 0,
      retryable: 0,
      needsConfig: 0,
      terminal: 0,
      failed: 0,
      syncing: false,
      online: isOnline(),
    };
  }
}

/** 判断是否allowedblob。 */
function isAllowedBlob(blob: Blob): boolean {
  if (!blob.type) return false;
  return ALLOWED_BLOB_TYPES.some((pattern) => pattern.test(blob.type));
}

/** 处理周报摘要blob。 */
async function digestBlob(blob: Blob): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (!window.isSecureContext) return null;
  const subtle = window.crypto?.subtle;
  if (!subtle) return null;
  try {
    const buffer = await blob.arrayBuffer();
    const digest = await subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

/** 入队采集页。 */
export async function enqueueCapture(input: EnqueueInput): Promise<EnqueueResult> {
  const blob = input.blob ?? undefined;
  if (blob && !isAllowedBlob(blob)) {
    return { status: "invalid_media", fingerprintAvailable: false };
  }
  if (input.kind !== "doubt" && input.kind !== "quick-note" && !blob) {
    return { status: "invalid_media", fingerprintAvailable: false };
  }

  const sha256 = blob ? await digestBlob(blob) : null;
  const fingerprintAvailable = sha256 !== null;
  const idempotencyKey =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `key-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  try {
    const db = getDb();
    if (sha256) {
      const duplicate = await db.queue
        .where("sessionId")
        .equals(input.sessionId)
        .filter((item) => item.kind === input.kind && item.sha256 === sha256 &&
          (input.kind !== "audio" || (
            item.payload.startMs === input.payload.startMs && item.payload.endMs === input.payload.endMs
          )))
        .first();
      if (duplicate) {
        return { status: "duplicate", itemId: duplicate.id, fingerprintAvailable };
      }
    }
    const item: OutboxItem = {
      idempotencyKey,
      sha256,
      endpoint: input.endpoint || endpointForOutbox(input.kind, input.sessionId),
      kind: input.kind,
      sessionId: input.sessionId,
      payload: input.payload,
      blob,
      filename: input.filename,
      status: "pending",
      attempts: 0,
      createdAt: Date.now(),
    };
    const itemId = await db.queue.add(item);
    notify();
    return { status: "queued", itemId, fingerprintAvailable };
  } catch {
    return { status: "storage_unavailable", fingerprintAvailable };
  }
}

/** 处理queued课堂录音end。 */
export async function queuedAudioEnd(sessionId: string): Promise<number> {
  try {
    const queued = await getDb().queue.where("sessionId").equals(sessionId).toArray();
    return queued.reduce((end, item) =>
      item.kind === "audio" ? Math.max(end, Number(item.payload.endMs) || 0) : end, 0);
  } catch {
    return 0;
  }
}

/** 清洗转义reason。 */
function sanitizeReason(message: string): string {
  return message
    .replace(/Traceback[\s\S]*/i, "")
    .replace(/[A-Za-z]:\\[^\s]+/g, "<path>")
    .replace(/\/(?:home|Users|var|tmp)\/[^\s]+/g, "<path>")
    .replace(/\bsqlite\w*/gi, "database")
    .slice(0, 200)
    .trim();
}

/** 处理pickbackoff。 */
function pickBackoff(attempts: number): number {
  const index = Math.min(Math.max(attempts - 1, 0), NETWORK_BACKOFF_MS.length - 1);
  return NETWORK_BACKOFF_MS[index];
}

/** 处理pickserverbackoff。 */
function pickServerBackoff(attempts: number): number {
  const index = Math.min(Math.max(attempts - 1, 0), SERVER_BACKOFF_MS.length - 1);
  return SERVER_BACKOFF_MS[index];
}

/** 判断是否parked。 */
function isParked(error: ApiError): boolean {
  return (
    error.status === 415 ||
    error.status === 422 ||
    error.status === 409 ||
    (error.status >= 400 && error.status < 500 && PARKED_CODES.has(error.view.errorCode))
  );
}

/** 构建body。 */
async function buildBody(item: OutboxItem): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  if (item.kind === "doubt" || item.kind === "quick-note") {
    return {
      body: JSON.stringify(item.payload),
      headers: { "Content-Type": "application/json" },
    };
  }
  if (!item.blob) {
    throw new ApiError("INVALID_MEDIA_FORMAT", "离线队列缺少媒体文件。", 415);
  }
  const form = new FormData();
  switch (item.kind) {
    case "audio": {
      form.append("audio", item.blob, item.filename || "chunk.wav");
      form.append("start_ms", String(item.payload.startMs ?? 0));
      form.append("end_ms", String(item.payload.endMs ?? 0));
      if (item.payload.speakerId) form.append("speaker_id", String(item.payload.speakerId));
      if (item.payload.transcript) form.append("transcript", String(item.payload.transcript));
      break;
    }
    case "snapshot": {
      form.append("image", item.blob, item.filename || "snapshot.jpg");
      form.append("captured_at_ms", String(item.payload.capturedAtMs ?? 0));
      form.append("source_type", String(item.payload.sourceType ?? "board"));
      break;
    }
    case "ppt": {
      form.append("file", item.blob, item.filename || "slides.pdf");
      break;
    }
    default:
      throw new ApiError("INVALID_MEDIA_FORMAT", `未知队列类型 ${item.kind}`, 415);
  }
  if (item.sha256) form.append("sha256", item.sha256);
  return { body: form, headers: {} };
}

/** 发送item。 */
async function sendItem(item: OutboxItem): Promise<void> {
  const { body, headers } = await buildBody(item);
  await typedCallRaw(item.endpoint, {
    method: "POST",
    body,
    headers,
    idempotencyKey: item.idempotencyKey,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("scholarpulse:outbox-synced", {
        detail: { kind: item.kind, sessionId: item.sessionId },
      }),
    );
  }
}

/** 处理claimnext。 */
async function claimNext(): Promise<OutboxItem | null> {
  const db = getDb();

  const items = await db.queue.orderBy("createdAt").toArray();
  const now = Date.now();
  for (const item of items) {
    if (!item.id) continue;
    const reclaimable =
      item.status === "syncing" && now - (item.claimedAt ?? 0) > SYNCING_RECLAIM_MS;
    const retryable =
      item.status === "pending" || item.status === "retryable" || reclaimable;
    if (!retryable) continue;
    if ((item.nextRetryAt ?? 0) > now) continue;

    const claimed = await db.transaction("rw", db.queue, async () => {
      const current = await db.queue.get(item.id as number);
      if (!current) return null;
      const currentReclaimable =
        current.status === "syncing" &&
        Date.now() - (current.claimedAt ?? 0) > SYNCING_RECLAIM_MS;
      const stillRetryable =
        current.status === "pending" || current.status === "retryable" || currentReclaimable;
      if (!stillRetryable || (current.nextRetryAt ?? 0) > Date.now()) return null;
      await db.queue.update(current.id as number, {
        status: "syncing",
        claimedAt: Date.now(),
      });
      return { ...current, status: "syncing" as OutboxStatus, claimedAt: Date.now() };
    });
    if (claimed) return claimed;
  }
  return null;
}

/** 删除item。 */
async function deleteItem(item: OutboxItem): Promise<void> {
  const db = getDb();
  if (!item.id) return;
  await db.transaction("rw", db.queue, async () => {
    await db.queue.delete(item.id as number);
  });
}

/** 处理parkitem。 */
async function parkItem(
  item: OutboxItem,
  message: string,
  terminalReason: string,
): Promise<void> {
  const db = getDb();
  if (!item.id) return;
  await db.queue.update(item.id, {
    status: "terminal",
    attempts: item.attempts + 1,
    lastError: sanitizeReason(message),
    terminalReason,
    claimedAt: undefined,
    nextRetryAt: undefined,
  });
}

/** 调度重试。 */
async function scheduleRetry(
  item: OutboxItem,
  error: ApiError,
): Promise<{ pauseQueue: boolean; exhausted: boolean }> {
  const attempts = item.attempts + 1;
  const exhausted = attempts >= MAX_RETRY_ATTEMPTS;
  let delay = 0;
  let pauseQueue = false;
  let needsConfig = false;

  if (error.status === 0 || error.category === "network") {
    delay = pickBackoff(attempts);
  } else if (error.category === "rate") {
    delay = Math.min(
      Math.max((error.retryAfterSec ?? 0) * 1000, pickBackoff(attempts)),
      RATE_LIMIT_CEILING_MS,
    );
    if (error.view.errorCode === "UPSTREAM_CIRCUIT_OPEN") {
      delay = Math.max((error.retryAfterSec ?? 0) * 1000, CIRCUIT_PAUSE_MS);
      pauseQueue = true;
    }
  } else if (error.status === 503 || error.category === "auth") {
    delay = Math.max((error.retryAfterSec ?? 0) * 1000, CIRCUIT_PAUSE_MS);
    pauseQueue = true;
    needsConfig = true;
  } else {
    delay = pickServerBackoff(attempts);
  }

  const db = getDb();
  if (!item.id) return { pauseQueue, exhausted };
  await db.queue.update(item.id, {
    status: needsConfig ? "needs_config" : exhausted ? "terminal" : "retryable",
    attempts,
    lastError: sanitizeReason(error.view.detail),
    terminalReason: exhausted ? error.view.errorCode : undefined,
    claimedAt: undefined,
    nextRetryAt: exhausted || needsConfig ? undefined : Date.now() + delay,
  });
  if (!exhausted && !needsConfig) armRetryTimer(delay);
  return { pauseQueue, exhausted };
}

/** 执行同步。 */
async function runSync(): Promise<QueueSyncResult> {
  const failures: OutboxFailure[] = [];
  const errors: string[] = [];
  let synced = 0;

  if (!isOnline()) {
    const snapshot = await getQueueSnapshot();
    return {
      synced: 0,
      remaining: snapshot.pending + snapshot.failed,
      errors: ["当前处于离线状态，保留本地队列。"],
      failures,
    };
  }

  let paused = false;
  for (;;) {
    if (paused) break;
    let item: OutboxItem | null = null;
    try {
      item = await claimNext();
    } catch {
      break;
    }
    if (!item) break;

    try {
      await sendItem(item);
      await deleteItem(item);
      synced += 1;
      notify();
    } catch (caught) {
      const error = toApiError(caught);
      if (error instanceof ApiError && isParked(error)) {
        await parkItem(item, error.view.detail, error.view.errorCode);
        failures.push({
          idempotencyKey: item.idempotencyKey,
          errorCode: error.view.errorCode,
          status: error.status,
          message: error.view.detail,
          terminalReason: error.view.errorCode,
        });
        errors.push(error.view.detail);
        notify();
        continue;
      }

      const schedule = await scheduleRetry(item, error);
      failures.push({
        idempotencyKey: item.idempotencyKey,
        errorCode: error.view.errorCode,
        status: error.status,
        message: error.view.detail,
        terminalReason: schedule.exhausted ? "RETRY_EXHAUSTED" : undefined,
      });
      errors.push(error.view.detail);
      notify();
      paused = schedule.pauseQueue;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      paused = true;
    }
  }

  const snapshot = await getQueueSnapshot();
  return {
    synced,
    remaining: snapshot.pending + snapshot.failed,
    errors,
    failures,
  };
}

/** 同步待传队列。 */
export function syncOutbox(): Promise<QueueSyncResult> {
  if (inflight) return inflight;
  inflight = runSync().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** 入队上传。 */
export async function enqueueUpload(
  item: {
    sessionId: string;
    kind: OutboxKind;
    payload: Record<string, unknown>;
    blob?: Blob;
    filename?: string;
  },
): Promise<number> {
  const result = await enqueueCapture(item);
  return result.itemId ?? -1;
}

/** 获取pending统计数量。 */
export async function getPendingCount(): Promise<number> {
  const snapshot = await getQueueSnapshot();
  return snapshot.pending + snapshot.failed + (snapshot.syncing ? 1 : 0);
}

/** 同步离线队列。 */
export async function syncQueue(): Promise<QueueSyncResult> {
  return syncOutbox();
}
