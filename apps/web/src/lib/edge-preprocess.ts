"use client";

import { analyzeImage, computeRms } from "./audio";
import { getDb, type EdgeMetricsRecord } from "./db";

/**
 * 16 kHz 单声道分片静音检测阈值（可由 NEXT_PUBLIC_EDGE_VAD_THRESHOLD 覆盖），
 * 设为 0.0025 避免电脑/手机远场低音量人声被误判为静音。
 */
export const EDGE_VAD_THRESHOLD = 0.0025;
const EDGE_SAMPLE_RATE = 16000;
const EDGE_BYTES_PER_SECOND = EDGE_SAMPLE_RATE * 2;

export interface ChunkVerdict {
  silent: boolean;
  rms: number;
  durationSec: number;
  bytes: number;
}

export interface ImageVerdict {
  blurScore: number;
  brightness: number;
  verdict: "pass" | "warn" | "fail";
  message: string;
}

export interface EdgeMetrics {
  droppedSilenceSec: number;
  savedBytes: number;
  uploadedBytes: number;
  vadEvents: number;
  blurEvents: number;
  overrideEvents: number;
  persisted?: boolean;
}

const LOCAL_SESSION = "local";
let activeSessionId = LOCAL_SESSION;
const memoryStore = new Map<string, EdgeMetrics>();

/** 处理emptymetrics。 */
function emptyMetrics(): EdgeMetrics {
  return {
    droppedSilenceSec: 0,
    savedBytes: 0,
    uploadedBytes: 0,
    vadEvents: 0,
    blurEvents: 0,
    overrideEvents: 0,
  };
}

/** 处理bindedge课堂实录。 */
export function bindEdgeSession(sessionId: string | null | undefined): void {
  activeSessionId = sessionId && sessionId.length > 0 ? sessionId : LOCAL_SESSION;
}

/** 处理助教记忆。 */
function memoryFor(sessionId: string): EdgeMetrics {
  const existing = memoryStore.get(sessionId);
  if (existing) return existing;
  const created = emptyMetrics();
  memoryStore.set(sessionId, created);
  return created;
}

/** 合并merge。 */
function merge(base: EdgeMetrics, delta: Partial<EdgeMetrics>): EdgeMetrics {
  return {
    droppedSilenceSec: base.droppedSilenceSec + (delta.droppedSilenceSec ?? 0),
    savedBytes: base.savedBytes + (delta.savedBytes ?? 0),
    uploadedBytes: base.uploadedBytes + (delta.uploadedBytes ?? 0),
    vadEvents: base.vadEvents + (delta.vadEvents ?? 0),
    blurEvents: base.blurEvents + (delta.blurEvents ?? 0),
    overrideEvents: base.overrideEvents + (delta.overrideEvents ?? 0),
    persisted: base.persisted,
  };
}

/** 记录edge课堂事件。 */
async function recordEdgeEvent(delta: Partial<EdgeMetrics>): Promise<void> {
  const sessionId = activeSessionId;
  const next = merge(memoryFor(sessionId), delta);
  memoryStore.set(sessionId, next);
  try {
    const db = getDb();
    await db.transaction("rw", db.edgeMetrics, async () => {
      const existing = await db.edgeMetrics.get(sessionId);
      const record: EdgeMetricsRecord = {
        id: sessionId,
        sessionId,
        droppedSilenceSec: (existing?.droppedSilenceSec ?? 0) + (delta.droppedSilenceSec ?? 0),
        savedBytes: (existing?.savedBytes ?? 0) + (delta.savedBytes ?? 0),
        uploadedBytes: (existing?.uploadedBytes ?? 0) + (delta.uploadedBytes ?? 0),
        vadEvents: (existing?.vadEvents ?? 0) + (delta.vadEvents ?? 0),
        blurEvents: (existing?.blurEvents ?? 0) + (delta.blurEvents ?? 0),
        overrideEvents: (existing?.overrideEvents ?? 0) + (delta.overrideEvents ?? 0),
        updatedAt: Date.now(),
      };
      await db.edgeMetrics.put(record);
    });
    const stored = memoryStore.get(sessionId);
    if (stored) memoryStore.set(sessionId, { ...stored, persisted: true });
  } catch {
    const stored = memoryStore.get(sessionId);
    if (stored) memoryStore.set(sessionId, { ...stored, persisted: false });
  }
}

/** 处理classify音频切片。 */
export function classifyChunk(samples: Float32Array, bytes: number): ChunkVerdict {
  const rms = computeRms(samples);
  const threshold =
    typeof process !== "undefined" && process.env.NEXT_PUBLIC_EDGE_VAD_THRESHOLD
      ? Number(process.env.NEXT_PUBLIC_EDGE_VAD_THRESHOLD)
      : EDGE_VAD_THRESHOLD;
  const silent = rms <= threshold;
  const payloadBytes = Math.max(0, bytes - 44);
  const durationSec = payloadBytes / EDGE_BYTES_PER_SECOND;

  if (silent) {
    void recordEdgeEvent({
      droppedSilenceSec: durationSec,
      savedBytes: bytes,
      vadEvents: 1,
    });
  } else {
    void recordEdgeEvent({ uploadedBytes: bytes });
  }

  return { silent, rms, durationSec, bytes };
}

/** 处理assess图像。 */
export function assessImage(canvas: HTMLCanvasElement): ImageVerdict {
  let quality: { blurScore: number; brightness: number; warning: string | null };
  try {
    quality = analyzeImage(canvas);
  } catch {
    const failed: ImageVerdict = {
      blurScore: 0,
      brightness: 0,
      verdict: "fail",
      message: "无法识别的图片格式",
    };
    void recordEdgeEvent({ blurEvents: 1 });
    return failed;
  }

  const verdict: ImageVerdict = {
    blurScore: quality.blurScore,
    brightness: quality.brightness,
    verdict: quality.warning ? "warn" : "pass",
    message: quality.warning ?? "画质检查通过",
  };
  if (verdict.verdict !== "pass") {
    void recordEdgeEvent({ blurEvents: 1 });
  }
  return verdict;
}

/** 记录override。 */
export function recordOverride(): void {
  void recordEdgeEvent({ overrideEvents: 1 });
}

/** 获取edgemetrics。 */
export function getEdgeMetrics(): Promise<EdgeMetrics> {
  return readEdgeMetrics();
}

/** 读取edgemetrics。 */
async function readEdgeMetrics(): Promise<EdgeMetrics> {
  const sessionId = activeSessionId;
  try {
    const db = getDb();
    const record = await db.edgeMetrics.get(sessionId);
    if (!record) {
      memoryStore.set(sessionId, { ...emptyMetrics(), persisted: true });
      return { ...emptyMetrics(), persisted: true };
    }
    const metrics: EdgeMetrics = {
      droppedSilenceSec: record.droppedSilenceSec,
      savedBytes: record.savedBytes,
      uploadedBytes: record.uploadedBytes,
      vadEvents: record.vadEvents,
      blurEvents: record.blurEvents,
      overrideEvents: record.overrideEvents,
      persisted: true,
    };
    memoryStore.set(sessionId, metrics);
    return metrics;
  } catch {
    const fallback = memoryFor(sessionId);
    return { ...fallback, persisted: false };
  }
}