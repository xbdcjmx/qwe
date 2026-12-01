"use client";

import { accountStorageKey, authWebSocketProtocols } from "@/lib/auth-session";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  CloudOff,
  Copy,
  FileAudio,
  FileUp,
  HelpCircle,
  Layers,
  Loader2,
  Mic,
  PenLine,
  RefreshCw,
  Scan,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { ErrorRouting } from "@/components/error-routing";
import { KatexMarkdown } from "@/components/katex-markdown";
import { extractSpeakerTurns, hasSpeakerDiarizationData } from "@/components/speaker-transcript";
import { Dialog } from "@/components/ui/dialog";
import { useGlobalRecorder } from "@/providers/global-recorder-provider";

const BoardEditorModal = dynamic(
  () => import("@/components/board-editor-modal").then((mod) => mod.BoardEditorModal),
  { ssr: false },
);
const DoubtMarkerList = dynamic(
  () => import("@/components/doubt-marker-list").then((mod) => mod.DoubtMarkerList),
  { ssr: false },
);
const QuickNoteDrawer = dynamic(
  () => import("@/components/quick-note-drawer").then((mod) => mod.QuickNoteDrawer),
  { ssr: false },
);
const SpeakerTranscript = dynamic(
  () => import("@/components/speaker-transcript").then((mod) => mod.SpeakerTranscript),
  { ssr: false },
);
const DeleteConfirmDialog = dynamic(
  () => import("@/components/ui/delete-confirm-dialog").then((mod) => mod.DeleteConfirmDialog),
  { ssr: false },
);
import {
  ApiError,
  categorizeError,
  getWsBase,
  mediaUrl,
  toApiError,
  typedCall,
  typedCallRaw,
} from "@/lib/api";
import {
  drawWaveform,
  encodeWav,
  float32ToInt16,
  mergeFloat32,
  resample,
} from "@/lib/audio";
import type { BoardEnhanceMode, QuadCorners } from "@/lib/board-enhance";
import { buildSessionLink } from "@/lib/session-link";
import {
  filterRealCourses,
  isHomeworkContainerSession,
  isQuickNoteSession,
} from "@/lib/course-filters";
import type { PluginListenerHandle } from "@capacitor/core";
import { capturePhoto, isNative, isOnline, onNetworkChange, requestMicrophoneStream, vibrate } from "@/lib/device";
import { hapticStartRecord, hapticStopRecord, hapticSuccess } from "@/lib/haptics";
import {
  getBackgroundRecorderPlugin,
  hasNativeBackgroundRecorder,
  readNativeFileAsFile,
  type BackgroundRecorderPluginInterface,
  type NativeRecorderDoubt,
  type NativeRecorderSegment,
} from "@/lib/native-capabilities";
import {
  assessImage,
  bindEdgeSession,
  classifyChunk,
  recordOverride,
} from "@/lib/edge-preprocess";
import {
  enqueueCapture,
  getFailedItems,
  getQueueSnapshot,
  onOutboxChange,
  queuedAudioEnd,
  statusForFailure,
  syncOutbox,
  type EnqueueResult,
  type QueueSnapshot,
} from "@/lib/offline-queue";
import { useEventStream } from "@/lib/sse";
import { readSessionsCache, writeSessionsCache } from "@/lib/session-cache";
import type { AudioSegment, Course, SessionDetail, SessionSummary } from "@/lib/types";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";
import { queryKeys } from "@/queries/keys";
import { cn, formatClock, formatDateTime, formatElapsed } from "@/lib/utils";

const CHUNK_SECONDS = 120;
const PENDING_CAMERA_KEY = "scholarpulse:pending-camera";

/** 处理recordable课堂实录列表。 */
function recordableSessions(items: SessionSummary[]) {
  return items.filter(
    (item) =>
      item.sessionMode !== "assistant_notes" &&
      item.sessionMode !== "assistant_cards" &&
      !isQuickNoteSession(item) &&
      !isHomeworkContainerSession(item),
  );
}

type CapturePhase = "idle" | "requesting" | "recording" | "stopping" | "interrupted" | "error";

interface CaptureContext {
  sessionId: string;
  operationId: string;
  startedAtMs: number;
  cancelled: boolean;
  offsetMs: number;
  meeting: boolean;
  savedChunks: number;
  storageError: boolean;
}

interface PendingPhoto {
  blob: Blob;
  url: string;
  warning: string | null;
  verdict: "pass" | "warn" | "fail";
  capturedAtMs: number;
  sessionId: string;
  sourceCanvas?: HTMLCanvasElement;
  corners?: QuadCorners;
  enhanceMode?: BoardEnhanceMode;
  appliedEnhanceLabel?: string | null;
  glarePercent?: number;
}

interface JobFallback {
  jobId: string;
  status: string;
  percent: number;
  doneCount?: number;
  totalCount?: number;
  error?: string | null;
}

interface BrowserSpeechAlternative {
  transcript: string;
}

interface BrowserSpeechResult {
  isFinal: boolean;
  [index: number]: BrowserSpeechAlternative | undefined;
}

interface BrowserSpeechResultEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechResult;
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechConstructor = new () => BrowserSpeechRecognition;

interface DecomposedSection {
  title: string;
  blockType: string;
  contentMd: string;
  startMs: number;
  endMs: number;
}

interface TranscriptDecomposeResult {
  sessionId: string;
  createdCount: number;
  usedLlm: boolean;
  model?: string | null;
  summaryMd: string;
  sections: DecomposedSection[];
}

/** 判断是否placeholder逐字稿。 */
function isPlaceholderTranscript(text?: string | null): boolean {
  const cleaned = (text ?? "").trim();
  if (!cleaned) return true;
  return (
    cleaned === "[未配置ASR]" ||
    cleaned === "[静音略过]" ||
    cleaned === "[暂无语音识别]" ||
    cleaned === "[语音分片待转写]"
  );
}

/** 处理离线队列消息。 */
function queueMessage(result: EnqueueResult): { text: string; tone: "ok" | "warn" } | null {
  switch (result.status) {
    case "queued":
      return { text: "已记录到本地队列。", tone: "ok" };
    case "duplicate":
      return { text: "内容已入队（内容指纹重复，已去重）。", tone: "ok" };
    case "invalid_media":
      return { text: "该次上传无效：文件格式不被支持。", tone: "warn" };
    case "storage_unavailable":
      return { text: "本地存储不可用，请检查浏览器设置。", tone: "warn" };
    default:
      return null;
  }
}


/** 页面组件：渲染采集页视图并管理页面交互状态。 */
export default function CapturePage() {
  const queryClient = useQueryClient();
  const globalRecorder = useGlobalRecorder();
  const coursesQuery = useCoursesQuery();
  const realCourses = useMemo(
    () => filterRealCourses((coursesQuery.data ?? []) as Course[]),
    [coursesQuery.data],
  );
  const sessionsQuery = useSessionsQuery();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeId, setActiveId] = useState("");
  const [meetingRequested, setMeetingRequested] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [courseName, setCourseName] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [eventDrawerMode, setEventDrawerMode] = useState<"question" | "homework" | "highlight" | "note">("note");
  const [doubtRefresh, setDoubtRefresh] = useState(0);

  const [capturePhase, setCapturePhase] = useState<CapturePhase>("idle");
  const [nativeBgActive, setNativeBgActive] = useState(false);
  const recording = capturePhase === "recording";
  const captureBusy = capturePhase !== "idle" && capturePhase !== "error";
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [captions, setCaptions] = useState<string[]>([]);
  const [interimCaption, setInterimCaption] = useState("");
  const [asrState, setAsrState] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const [asrEngineLabel, setAsrEngineLabel] = useState<"ws" | "browser" | "idle">("idle");
  const [asrError, setAsrError] = useState<string | null>(null);
  const [sessionSegments, setSessionSegments] = useState<AudioSegment[]>([]);
  const [mergedAudioUrl, setMergedAudioUrl] = useState<string | null>(null);
  const [retranscribing, setRetranscribing] = useState(false);
  const [transcriptViewMode, setTranscriptViewMode] = useState<"speakers" | "editor">("speakers");
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [audioImporting, setAudioImporting] = useState(false);
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [transcriptDirty, setTranscriptDirty] = useState(false);
  const [decomposing, setDecomposing] = useState(false);
  const [decomposeResult, setDecomposeResult] = useState<TranscriptDecomposeResult | null>(null);
  const [hadOutboxActivity, setHadOutboxActivity] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const [queue, setQueue] = useState<QueueSnapshot>({
    pending: 0,
    retryable: 0,
    needsConfig: 0,
    terminal: 0,
    failed: 0,
    syncing: false,
    online: true,
  });
  const [photo, setPhoto] = useState<PendingPhoto | null>(null);
  const [boardEditorOpen, setBoardEditorOpen] = useState(false);
  const [boardEnhancing, setBoardEnhancing] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [error, setError] = useState<ApiError | null>(null);
  const [queueFailure, setQueueFailure] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cachedSessionsAt, setCachedSessionsAt] = useState<number | null>(null);

  const [jobId, setJobId] = useState<string | null>(null);
  const [jobFallback, setJobFallback] = useState<JobFallback | null>(null);
  const [pptUploading, setPptUploading] = useState(false);
  const [pptAllFailed, setPptAllFailed] = useState(false);
  const [deleteSegmentTarget, setDeleteSegmentTarget] = useState<AudioSegment | null>(null);
  const [deleteAllAudioOpen, setDeleteAllAudioOpen] = useState(false);
  const [deleteSessionOpen, setDeleteSessionOpen] = useState(false);
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [generatingFlashcards, setGeneratingFlashcards] = useState(false);
  const [generatedFlashcardsCount, setGeneratedFlashcardsCount] = useState<number | null>(null);
  const fallbackJobRef = useRef<string | null>(null);
  const lastPptRef = useRef<File | null>(null);
  const pptInputRef = useRef<HTMLInputElement | null>(null);

  const activeIdRef = useRef("");
  const recordingRef = useRef(false);
  const captureContextRef = useRef<CaptureContext | null>(null);
  const capturePhaseRef = useRef<CapturePhase>("idle");
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const sampleChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(16000);
  const sentSamplesRef = useRef(0);
  const totalSamplesRef = useRef(0);
  const startedAtRef = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const wsAsrStartedRef = useRef(false);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const pendingSpeechRef = useRef<string[]>([]);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioImportRef = useRef<HTMLInputElement | null>(null);
  const pendingAudioWrites = useRef(new Set<Promise<void>>());
  const nativeBgActiveRef = useRef(false);
  const nativeElapsedMsRef = useRef(0);
  const nativeAmpRef = useRef(0);
  const nativeStopResolverRef = useRef<(() => void) | null>(null);
  const syncedNativeSegmentsRef = useRef(new Set<string>());
  const syncedNativeDoubtsRef = useRef(new Set<string>());

  /** 以真实采集样本数计算时长，避免后台/中断期间把墙钟差当成录音时长。 */
  const audioElapsedMs = useCallback(() => {
    if (nativeBgActiveRef.current) {
      return Math.max(0, Math.round(nativeElapsedMsRef.current));
    }
    const rate = sampleRateRef.current || 16000;
    return Math.round(((sentSamplesRef.current + totalSamplesRef.current) / rate) * 1000);
  }, []);

  const jobStream = useEventStream(
    jobId ? `/jobs/${jobId}/events` : null,
    {},
    { method: "GET" },
  );

  const refreshQueue = useCallback(async () => {
    try {
      const snapshot = await getQueueSnapshot();
      setQueue(snapshot);
      if (snapshot.pending + snapshot.failed > 0) {
        setHadOutboxActivity(true);
      }
      const failures = await getFailedItems();
      if (failures.length > 0) {
        const failure = failures[0];
        const status = statusForFailure(failure.errorCode);
        setQueueFailure(
          new ApiError(failure.errorCode, failure.message, status, undefined, {
            category: categorizeError(failure.errorCode, status),
          }),
        );
      } else {
        setQueueFailure(null);
      }
    } catch {
      /* IndexedDB may be unavailable in private mode */
    }
  }, []);

  const loadSessionAudioDetail = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setSessionSegments([]);
      setMergedAudioUrl(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const detail = await typedCall<SessionDetail>(`/sessions/${sessionId}/detail`);
      const segs = (detail.audioSegments ?? []).filter((s) => s.asrEngine !== "manual_note");
      setSessionSegments(segs);
      const urls = segs.map((s) => s.audioUrl).filter((u): u is string => Boolean(u));
      if (urls.length === 1) {
        setMergedAudioUrl(urls[0]);
      } else if (urls.length > 1) {
        try {
          const merged = await typedCall<{ mergedAudioUrl?: string | null }>(
            `/sessions/${encodeURIComponent(sessionId)}/audio/merge`,
            { method: "POST" },
          );
          setMergedAudioUrl(merged.mergedAudioUrl || urls[0]);
        } catch {
          setMergedAudioUrl(urls[0]);
        }
      } else {
        setMergedAudioUrl(null);
      }
    } catch {
      /* retain previous segments while offline */
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const handleRetranscribeSessionAudio = useCallback(async () => {
    const sid = activeIdRef.current;
    if (!sid || retranscribing) return;
    setRetranscribing(true);
    setError(null);
    try {
      const res = await typedCall<{ updated?: number; speakerCount?: number }>(
        `/sessions/${encodeURIComponent(sid)}/audio/retranscribe?force=true`,
        { method: "POST" },
      );
      await loadSessionAudioDetail(sid);
      setTranscriptDirty(false);
      setTranscriptViewMode("speakers");
      const spk = res.speakerCount && res.speakerCount >= 2 ? `，已区分 ${res.speakerCount} 位说话人` : "";
      setNotice(
        res.updated && res.updated > 0
          ? `已完成高精度识别${spk}，点击说话人标签可重命名。`
          : "已检查录音内容；若声音过小，可调高音量后重试或直接手动补充。",
      );
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setRetranscribing(false);
    }
  }, [loadSessionAudioDetail, retranscribing]);

  const seekAudioTo = useCallback((startMs: number) => {
    const el = audioPlayerRef.current;
    if (!el) return;
    const baseMs = sessionSegments.length > 0 ? Math.min(...sessionSegments.map((s) => s.startMs || 0)) : 0;
    const targetSec = Math.max(0, (startMs - baseMs) / 1000);
    try {
      el.currentTime = targetSec;
      void el.play().catch(() => {});
    } catch {
      /* ignore */
    }
  }, [sessionSegments]);

  const applySessions = useCallback((items: SessionSummary[]) => {
    const data = recordableSessions(items);
    setSessions(data);
    setCachedSessionsAt(null);
    void writeSessionsCache(items);
    if (
      data.length > 0 &&
      (!activeIdRef.current || !data.some((item) => item.id === activeIdRef.current))
    ) {
      const initial = data.find((item) => item.sessionMode !== "meeting") ?? data[0];
      activeIdRef.current = initial.id;
      setActiveId(initial.id);
      bindEdgeSession(initial.id);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
  }, [queryClient]);

  useEffect(() => {
    if (sessionsQuery.data) {
      applySessions(sessionsQuery.data);
      setError(null);
      setLoading(false);
      return;
    }
    if (!sessionsQuery.error) return;
    let cancelled = false;
    const apiError = toApiError(sessionsQuery.error);
    setError(apiError);
    setLoading(false);
    if (apiError.category !== "network") return;
    void readSessionsCache().then((cached) => {
      if (cancelled || !cached) return;
      const data = recordableSessions(cached.sessions);
      setSessions(data);
      setCachedSessionsAt(cached.updatedAt);
      if (!activeIdRef.current && data.length > 0) {
        activeIdRef.current = data[0].id;
        setActiveId(data[0].id);
        bindEdgeSession(data[0].id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applySessions, sessionsQuery.data, sessionsQuery.error]);

  const handleSync = useCallback(async () => {
    try {
      const result = await syncOutbox();
      if (result.synced > 0) {
        setNotice(`已从本地队列同步 ${result.synced} 项。`);
      }
      if (result.failures.length > 0) {
        const failure = result.failures[0];
        setError(
          new ApiError(failure.errorCode, failure.message, failure.status, undefined, {
            category:
              failure.status === 415
                ? "media"
                : failure.status === 422
                  ? "citation"
                  : failure.status === 0
                    ? "network"
                    : "server",
            view: {
              errorCode: failure.errorCode,
              status: failure.status,
              detail: failure.message,
              category:
                failure.status === 415
                  ? "media"
                  : failure.status === 422
                    ? "citation"
                    : failure.status === 0
                      ? "network"
                      : "server",
            },
          }),
        );
      }
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      await refreshQueue();
    }
  }, [refreshQueue]);

  useEffect(() => {
    setHydrated(true);
  }, []);

  useEffect(() => {
    void loadSessions();
    void refreshQueue();
    const unsubscribe = onOutboxChange((snapshot) => {
      setQueue(snapshot);
      void refreshQueue();
    });
    const unsubscribeNetwork = onNetworkChange((online) => {
      setQueue((previous) => ({ ...previous, online }));
      if (online) {
        notifyOnline();
      }
    });
    const notifyOnline = () => {
      void syncOutbox().finally(() => {
        void refreshQueue();
      });
    };
    if (isOnline()) notifyOnline();
    return () => {
      unsubscribe();
      unsubscribeNetwork();
    };
  }, [loadSessions, refreshQueue]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setMeetingRequested(params.get("mode") === "meeting");
    const requestedJob = params.get("jobId");
    if (requestedJob) setJobId(requestedJob);
    const requestedSession = params.get("sessionId");
    if (requestedSession) {
      // 从笔记/课堂详情「继续记录」进入时保留课堂上下文。
      activeIdRef.current = requestedSession;
      setActiveId(requestedSession);
      bindEdgeSession(requestedSession);
    }
  }, []);

  useEffect(() => {
    if (!jobId) return;
    if (jobStream.state.phase !== "error" && jobStream.state.phase !== "done") return;
    if (fallbackJobRef.current === jobId) return;
    fallbackJobRef.current = jobId;
    typedCall<JobFallback>(`/jobs/${jobId}`)
      .then((detail) => setJobFallback(detail))
      .catch(() => setJobFallback(null));
  }, [jobId, jobStream.state.phase]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setElapsed(audioElapsedMs());
    }, 250);
    return () => window.clearInterval(timer);
  }, [audioElapsedMs, recording]);

  useEffect(() => {
    let mounted = true;
    let frame = 0;
    const loop = () => {
      if (!mounted) return;
      if (canvasRef.current) {
        drawWaveform(canvasRef.current, analyserRef.current, recordingRef.current, nativeAmpRef.current);
      }
      frame = window.requestAnimationFrame(loop);
    };
    loop();
    return () => {
      mounted = false;
      window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  useEffect(() => {
    bindEdgeSession(activeId);
    setDecomposeResult(null);
    setTranscriptDirty(false);
    setTranscriptDraft("");
    if (activeId) {
      void loadSessionAudioDetail(activeId);
    } else {
      setSessionSegments([]);
    }
  }, [activeId, loadSessionAudioDetail]);

  useEffect(() => {
    const handleOutboxSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ kind?: string; sessionId?: string }>).detail;
      if (detail?.sessionId && detail.sessionId === activeIdRef.current) {
        if (detail.kind === "audio") {
          void loadSessionAudioDetail(detail.sessionId);
          void loadSessions();
        } else if (detail.kind === "doubt") {
          setDoubtRefresh((value) => value + 1);
        }
      }
    };
    window.addEventListener("scholarpulse:outbox-synced", handleOutboxSynced);
    return () => {
      window.removeEventListener("scholarpulse:outbox-synced", handleOutboxSynced);
    };
  }, [loadSessionAudioDetail, loadSessions]);

  useEffect(() => {
    if (transcriptDirty) return;
    const combined: string[] = [];
    const seen = new Set<string>();
    for (const seg of sessionSegments) {
      const text = seg.transcript?.trim() ?? "";
      if (!isPlaceholderTranscript(text) && !seen.has(text)) {
        seen.add(text);
        combined.push(text);
      }
    }
    for (const cap of captions) {
      const text = cap.trim();
      if (!isPlaceholderTranscript(text) && !seen.has(text)) {
        seen.add(text);
        combined.push(text);
      }
    }
    setTranscriptDraft(combined.join("\n"));
  }, [captions, sessionSegments, transcriptDirty]);

  const selectSession = async (id: string) => {
    if (id === activeIdRef.current) return;
    if (capturePhaseRef.current === "requesting") {
      cancelPending();
    } else if (
      capturePhaseRef.current === "recording" ||
      capturePhaseRef.current === "interrupted"
    ) {
      // 明确流程：先结束并保存原课堂录音，再切换。
      await stopRecording("switch");
    }
    setActiveId(id);
    activeIdRef.current = id;
    bindEdgeSession(id);
  };

  const createSession = async () => {
    setCreating(true);
    setError(null);
    try {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const fallbackTitle = `${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} 课堂录记`;
      const created = await typedCall<SessionSummary>("/sessions", {
        method: "POST",
        body: JSON.stringify({
          courseName: courseName.trim() || "未命名课程",
          title: title.trim() || fallbackTitle,
          deviceOrigin: "phone",
        }),
      });
      setSessions((previous) => [created, ...previous]);
      void writeSessionsCache([created, ...sessions]);
      queryClient.setQueryData<SessionSummary[]>(queryKeys.sessions(), (previous) =>
        previous ? [created, ...previous.filter((item) => item.id !== created.id)] : [created],
      );
      selectSession(created.id);
      setCourseName("");
      setTitle("");
      setShowCreate(false);
      setNotice("课堂已创建，点击中央大按钮即可开始录音。");
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setCreating(false);
    }
  };

  const ensureActiveSession = useCallback(async (): Promise<string | null> => {
    if (activeIdRef.current) return activeIdRef.current;
    try {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const autoTitle = `${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} 课堂录记`;
      const created = await typedCall<SessionSummary>("/sessions", {
        method: "POST",
        body: JSON.stringify({
          courseName: "今日课堂",
          title: autoTitle,
          deviceOrigin: "phone",
        }),
      });
      setSessions((previous) => [created, ...previous]);
      void writeSessionsCache([created, ...sessions]);
      queryClient.setQueryData<SessionSummary[]>(queryKeys.sessions(), (previous) =>
        previous ? [created, ...previous.filter((item) => item.id !== created.id)] : [created],
      );
      activeIdRef.current = created.id;
      setActiveId(created.id);
      bindEdgeSession(created.id);
      return created.id;
    } catch (caught) {
      setError(toApiError(caught));
      return null;
    }
  }, [queryClient, sessions]);

  const stopBrowserSpeech = useCallback(() => {
    const rec = speechRecRef.current;
    speechRecRef.current = null;
    setInterimCaption("");
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
      }
    }
  }, []);

  const startBrowserSpeech = useCallback(() => {
    if (typeof window === "undefined") return false;
    if (speechRecRef.current) return true;
    const win = window as unknown as {
      SpeechRecognition?: BrowserSpeechConstructor;
      webkitSpeechRecognition?: BrowserSpeechConstructor;
    };
    const SpeechCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechCtor) return false;

    try {
      const rec = new SpeechCtor();
      rec.lang = "zh-CN";
      rec.continuous = true;
      rec.interimResults = true;
      speechRecRef.current = rec;

      rec.onresult = (event) => {
        let interim = "";
        const finalized: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const text = item?.[0]?.transcript?.trim() ?? "";
          if (!text) continue;
          if (item.isFinal) {
            finalized.push(text);
          } else {
            interim += text;
          }
        }
        setInterimCaption(interim);
        if (finalized.length > 0) {
          pendingSpeechRef.current.push(...finalized);
          setCaptions((previous) => [...previous, ...finalized].slice(-16));
          setAsrState("live");
          setAsrEngineLabel("browser");
          setAsrError(null);
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === "no-speech" || ev.error === "aborted") return;
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setAsrEngineLabel("idle");
        }
      };

      rec.onend = () => {
        setInterimCaption("");
        if (
          speechRecRef.current === rec &&
          recordingRef.current &&
          capturePhaseRef.current === "recording"
        ) {
          window.setTimeout(() => {
            if (
              speechRecRef.current === rec &&
              recordingRef.current &&
              capturePhaseRef.current === "recording"
            ) {
              try {
                rec.start();
              } catch {
                /* ignore restart race */
              }
            }
          }, 250);
        }
      };

      rec.start();
      setAsrState("live");
      setAsrEngineLabel("browser");
      setAsrError(null);
      return true;
    } catch {
      speechRecRef.current = null;
      return false;
    }
  }, []);

  const connectAsr = (sessionId: string) => {
    if (!sessionId) return;
    wsAsrStartedRef.current = false;
    setAsrState("connecting");
    setAsrError(null);

    const activateFallback = (reason: string) => {
      if (wsAsrStartedRef.current) return;
      if (startBrowserSpeech()) return;
      setAsrState("error");
      setAsrEngineLabel("idle");
      setAsrError(reason);
    };

    try {
      const socket = new WebSocket(`${getWsBase()}/ws/asr/${sessionId}?captionsOnly=true`, authWebSocketProtocols());
      wsRef.current = socket;
      const handshakeTimer = window.setTimeout(() => {
        if (!wsAsrStartedRef.current && recordingRef.current) {
          try {
            socket.close();
          } catch {
            /* ignore */
          }
          activateFallback("实时字幕连接超时，请在设置中配置语音模型或使用支持语音识别的浏览器");
        }
      }, 2600);

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as {
            type: string;
            text?: string;
            message?: string;
          };
          if (payload.type === "sentence" && payload.text) {
            pendingSpeechRef.current.push(payload.text);
            setCaptions((previous) => [...previous, payload.text as string].slice(-16));
          }
          if (payload.type === "error") {
            window.clearTimeout(handshakeTimer);
            try {
              socket.close();
            } catch {
              /* ignore */
            }
            activateFallback(payload.message || "云端实时字幕不可用");
          }
          if (payload.type === "started") {
            window.clearTimeout(handshakeTimer);
            wsAsrStartedRef.current = true;
            setAsrState("live");
            setAsrEngineLabel("ws");
            setAsrError(null);
          }
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onerror = () => {
        window.clearTimeout(handshakeTimer);
        activateFallback("实时字幕连接不可用");
      };
      socket.onclose = () => {
        window.clearTimeout(handshakeTimer);
        if (!wsAsrStartedRef.current && !speechRecRef.current) {
          setAsrState((previous) => (previous === "error" ? "error" : "idle"));
        }
      };
    } catch {
      activateFallback("实时字幕连接失败");
    }
  };

  const flushChunk = useCallback(async (owner?: CaptureContext | null) => {
    const context = owner ?? captureContextRef.current;
    const chunks = sampleChunksRef.current;
    if (!context || chunks.length === 0) return;
    const rate = sampleRateRef.current || 16000;
    const chunkSamples = totalSamplesRef.current;
    const startMs = context.offsetMs + Math.round((sentSamplesRef.current / rate) * 1000);
    const endMs = context.offsetMs + Math.round(((sentSamplesRef.current + chunkSamples) / rate) * 1000);
    sentSamplesRef.current += chunkSamples;
    totalSamplesRef.current = 0;
    sampleChunksRef.current = [];
    const recognizedLines = pendingSpeechRef.current.splice(0);
    const chunkTranscript = recognizedLines.join(" ").trim();

    try {
      const blob = encodeWav(chunks, rate, 16000);
      const sessionId = context.sessionId;
      if (!owner && !context.meeting && !chunkTranscript) {
        const verdict = classifyChunk(mergeFloat32(chunks), blob.size);
        if (verdict.silent) {
          return;
        }
      }
      const result = await enqueueCapture({
        sessionId,
        kind: "audio",
        endpoint: `/sessions/${sessionId}/audio-chunk`,
        blob,
        filename: "chunk.wav",
        payload: chunkTranscript ? { startMs, endMs, transcript: chunkTranscript } : { startMs, endMs },
      });
      if (result.status === "queued" || result.status === "duplicate") {
        context.savedChunks += 1;
      } else {
        context.storageError = true;
      }
      await refreshQueue();
      const message = queueMessage(result);
      if (message) {
        setNotice(message.text);
        if (message.tone === "warn") setError(new ApiError("INVALID_MEDIA_FORMAT", message.text, 415));
      }
      if (isOnline()) void syncOutbox();
    } catch (caught) {
      context.storageError = true;
      setError(toApiError(caught));
    }
  }, [refreshQueue]);

  const handleAudioProcess = useCallback(
    (event: AudioProcessingEvent) => {
      if (capturePhaseRef.current !== "recording") return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      sampleChunksRef.current.push(copy);
      totalSamplesRef.current += copy.length;

      const rms = Math.max(
        0,
        Math.sqrt(
          copy.reduce((sum, sample) => sum + sample * sample, 0) / Math.max(1, copy.length),
        ),
      );
      setLevel(rms);

      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        const pcm = float32ToInt16(resample(copy, sampleRateRef.current, 16000));
        socket.send(pcm.buffer);
      }

      if (totalSamplesRef.current >= sampleRateRef.current * CHUNK_SECONDS) {
        const write = flushChunk();
        pendingAudioWrites.current.add(write);
        void write.finally(() => pendingAudioWrites.current.delete(write));
      }
    },
    [flushChunk],
  );

  const releaseAudioResources = useCallback(() => {
    recordingRef.current = false;
    stopBrowserSpeech();
    processorRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    analyserRef.current = null;
    wsRef.current?.close();
    wsRef.current = null;
    wsAsrStartedRef.current = false;
    setAsrEngineLabel("idle");
    void wakeLockRef.current?.release().catch(() => null);
    wakeLockRef.current = null;
  }, [stopBrowserSpeech]);

  const cancelPending = useCallback(() => {
    const context = captureContextRef.current;
    if (context) context.cancelled = true;
    releaseAudioResources();
    const audioContext = audioContextRef.current;
    audioContextRef.current = null;
    void audioContext?.close().catch(() => null);
    captureContextRef.current = null;
    capturePhaseRef.current = "idle";
    setCapturePhase("idle");
    setNotice("已取消本次录音；迟到的麦克风授权会立即释放。");
    setAsrState("idle");
  }, [releaseAudioResources]);

  const ingestNativeDoubts = useCallback(
    async (doubts: NativeRecorderDoubt[]) => {
      if (!Array.isArray(doubts) || doubts.length === 0) return 0;
      let added = 0;
      for (const item of doubts) {
        const sid = item.sessionId || activeIdRef.current;
        if (!sid) continue;
        const dedupeKey = `${sid}:${item.createdAtMs ?? 0}:${Math.round(item.atMs ?? 0)}`;
        if (syncedNativeDoubtsRef.current.has(dedupeKey)) continue;
        syncedNativeDoubtsRef.current.add(dedupeKey);
        try {
          await enqueueCapture({
            sessionId: sid,
            kind: "doubt",
            endpoint: `/sessions/${sid}/doubt-marker`,
            payload: {
              atMs: Math.max(0, Math.round(item.atMs ?? 0)),
              label: item.label || "通知栏快捷疑问",
              note: "",
            },
          });
          added += 1;
        } catch {
          syncedNativeDoubtsRef.current.delete(dedupeKey);
        }
      }
      if (added > 0) {
        await refreshQueue();
        if (isOnline()) {
          await syncOutbox().catch(() => null);
        }
        setDoubtRefresh((value) => value + 1);
      }
      return added;
    },
    [refreshQueue],
  );

  const ingestNativeSegments = useCallback(
    async (
      segments: NativeRecorderSegment[],
      plugin: BackgroundRecorderPluginInterface | null,
      ownerContext?: CaptureContext | null,
    ) => {
      if (!Array.isArray(segments) || segments.length === 0) return 0;
      let queued = 0;
      for (const seg of segments) {
        const sid = seg.sessionId || ownerContext?.sessionId || activeIdRef.current;
        if (!sid) continue;
        const dedupeKey = seg.filePath || `${sid}:${seg.fileName}:${seg.startMs}:${seg.endMs}`;
        if (syncedNativeSegmentsRef.current.has(dedupeKey)) continue;
        syncedNativeSegmentsRef.current.add(dedupeKey);
        try {
          const audioFile = await readNativeFileAsFile({
            filePath: seg.filePath,
            fileName: seg.fileName || "native-segment.wav",
            mimeType: seg.mimeType || "audio/wav",
            blob: seg.blob,
          });
          const result = await enqueueCapture({
            sessionId: sid,
            kind: "audio",
            endpoint: `/sessions/${sid}/audio-chunk`,
            blob: audioFile,
            filename: seg.fileName || "native-segment.wav",
            payload: {
              startMs: Math.max(0, Math.round(seg.startMs ?? 0)),
              endMs: Math.max(0, Math.round(seg.endMs ?? seg.durationMs ?? 0)),
            },
          });
          if (result.status === "queued" || result.status === "duplicate") {
            queued += 1;
            if (ownerContext) ownerContext.savedChunks += 1;
            if (plugin && seg.filePath) {
              void plugin.deleteSegmentFile({ filePath: seg.filePath }).catch(() => null);
            }
          } else if (ownerContext) {
            ownerContext.storageError = true;
          }
        } catch (caught) {
          syncedNativeSegmentsRef.current.delete(dedupeKey);
          if (ownerContext) ownerContext.storageError = true;
          setError(toApiError(caught));
        }
      }
      if (queued > 0) {
        await refreshQueue();
        if (isOnline()) void syncOutbox();
      }
      return queued;
    },
    [refreshQueue],
  );

  const syncNativePending = useCallback(
    async (
      plugin: BackgroundRecorderPluginInterface | null,
      ownerContext?: CaptureContext | null,
    ) => {
      if (!plugin) return { segments: 0, doubts: 0 };
      try {
        const drained = await plugin.drainPending();
        const doubtCount = await ingestNativeDoubts(drained?.doubts ?? []);
        const segCount = await ingestNativeSegments(drained?.segments ?? [], plugin, ownerContext);
        return { segments: segCount, doubts: doubtCount };
      } catch {
        return { segments: 0, doubts: 0 };
      }
    },
    [ingestNativeDoubts, ingestNativeSegments],
  );

  const finalizeNativeSessionUi = useCallback(
    async (sessionId: string, savedChunks: number) => {
      let ended = true;
      if (sessionId) {
        try {
          await typedCall(`/sessions/${sessionId}`, {
            method: "PATCH",
            body: JSON.stringify({ endedAt: new Date().toISOString() }),
          });
          if (isOnline()) {
            await syncOutbox().catch(() => null);
          }
          await loadSessionAudioDetail(sessionId);
          await loadSessions();
        } catch {
          ended = false;
        }
      }
      nativeBgActiveRef.current = false;
      setNativeBgActive(false);
      nativeAmpRef.current = 0;
      recordingRef.current = false;
      captureContextRef.current = null;
      capturePhaseRef.current = "idle";
      setCapturePhase("idle");
      setLevel(0);
      setNotice(
        savedChunks > 0
          ? ended
            ? "后台保活录音已保存并同步，可回放与分人转写。"
            : "后台保活录音已保存在本机，等待恢复网络后同步。"
          : "后台保活录音已结束。",
      );
    },
    [loadSessionAudioDetail, loadSessions],
  );

  // 原生 Android 后台保活录音：挂载恢复 + 通知栏「记疑问」/「停止录音」事件桥接
  useEffect(() => {
    const plugin = getBackgroundRecorderPlugin();
    if (!plugin) return;

    let disposed = false;
    const handles: PluginListenerHandle[] = [];

    const bind = async (promise: Promise<PluginListenerHandle>) => {
      try {
        const handle = await promise;
        if (disposed) {
          await handle.remove();
          return;
        }
        handles.push(handle);
      } catch {
        /* ignore */
      }
    };

    void bind(
      plugin.addListener("recordingTick", (data) => {
        if (disposed) return;
        nativeElapsedMsRef.current = Math.max(0, data.elapsedMs ?? 0);
        nativeAmpRef.current = Math.max(0, data.amplitude ?? 0);
        setElapsed(nativeElapsedMsRef.current);
        setLevel(nativeAmpRef.current);
      }),
    );

    void bind(
      plugin.addListener("doubtMarked", (data) => {
        if (disposed) return;
        void ingestNativeDoubts([
          {
            sessionId: data.sessionId,
            atMs: data.atMs,
            createdAtMs: data.createdAtMs,
            label: data.label || "通知栏快捷疑问",
          },
        ]).then((added) => {
          if (!disposed && added > 0) {
            setNotice(`已在 ${formatClock(data.atMs)} 记录疑问（共 ${data.doubtCount} 条）。`);
          }
        });
      }),
    );

    void bind(
      plugin.addListener("segmentReady", (seg) => {
        if (disposed) return;
        void ingestNativeSegments([seg], plugin, captureContextRef.current);
      }),
    );

    void bind(
      plugin.addListener("recordingStopped", (payload) => {
        if (disposed) return;
        const resolver = nativeStopResolverRef.current;
        if (resolver) {
          nativeStopResolverRef.current = null;
          resolver();
          return;
        }
        // 用户直接在通知栏点了「停止录音」
        const sid = payload.sessionId || captureContextRef.current?.sessionId || activeIdRef.current;
        const ctx = captureContextRef.current;
        capturePhaseRef.current = "stopping";
        setCapturePhase("stopping");
        setNotice("已从通知栏停止录音，正在保存音频分段…");
        void (async () => {
          await ingestNativeDoubts(payload.doubts ?? []);
          const segsFromEvent = await ingestNativeSegments(payload.segments ?? [], plugin, ctx);
          const drained = await syncNativePending(plugin, ctx);
          const totalSaved = (ctx?.savedChunks ?? 0) + segsFromEvent + drained.segments;
          if (!disposed) {
            await finalizeNativeSessionUi(sid, totalSaved);
          }
        })();
      }),
    );

    void bind(
      plugin.addListener("recordingError", (payload) => {
        if (disposed) return;
        nativeBgActiveRef.current = false;
        setNativeBgActive(false);
        recordingRef.current = false;
        captureContextRef.current = null;
        capturePhaseRef.current = "error";
        setCapturePhase("error");
        setError(new ApiError("NATIVE_RECORDER_ERROR", payload.message || "后台录音服务异常中断", 0));
      }),
    );

    void (async () => {
      try {
        const status = await plugin.getStatus();
        if (disposed || !status) return;
        if (status.active && status.sessionId) {
          activeIdRef.current = status.sessionId;
          setActiveId(status.sessionId);
          bindEdgeSession(status.sessionId);
          captureContextRef.current = {
            sessionId: status.sessionId,
            operationId: `native-resume-${Date.now()}`,
            startedAtMs: status.startWallMs || Date.now(),
            cancelled: false,
            offsetMs: status.offsetMs || 0,
            meeting: false,
            savedChunks: 0,
            storageError: false,
          };
          nativeBgActiveRef.current = true;
          setNativeBgActive(true);
          recordingRef.current = true;
          nativeElapsedMsRef.current = status.elapsedMs || 0;
          setElapsed(status.elapsedMs || 0);
          capturePhaseRef.current = "recording";
          setCapturePhase("recording");
          setNotice("已重连后台保活录音（切后台、锁屏或拍板书均不中断）。");
        }
        if ((status.pendingSegments?.length ?? 0) > 0 || (status.pendingDoubts?.length ?? 0) > 0) {
          const synced = await syncNativePending(plugin, captureContextRef.current);
          if (!disposed && (synced.segments > 0 || synced.doubts > 0)) {
            const parts: string[] = [];
            if (synced.segments > 0) parts.push(`${synced.segments} 段后台录音`);
            if (synced.doubts > 0) parts.push(`${synced.doubts} 条通知栏疑问`);
            setNotice(`已自动恢复并同步 ${parts.join("、")}。`);
            if (!status.active && activeIdRef.current) {
              void loadSessionAudioDetail(activeIdRef.current);
            }
          }
        }
      } catch {
        /* ignore native bridge errors */
      }
    })();

    return () => {
      disposed = true;
      for (const h of handles) {
        void h.remove();
      }
    };
  }, [finalizeNativeSessionUi, ingestNativeDoubts, ingestNativeSegments, loadSessionAudioDetail, syncNativePending]);

  const startRecording = async () => {
    if (
      capturePhaseRef.current === "requesting" ||
      capturePhaseRef.current === "recording" ||
      capturePhaseRef.current === "stopping" ||
      capturePhaseRef.current === "interrupted"
    ) {
      return;
    }
    const sessionId = (await ensureActiveSession()) ?? "";
    if (!sessionId) {
      return;
    }
    const context: CaptureContext = {
      sessionId,
      operationId:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `capture-${Date.now()}`,
      startedAtMs: Date.now(),
      cancelled: false,
      offsetMs: 0,
      meeting: meetingRequested || sessions.find((item) => item.id === sessionId)?.sessionMode === "meeting",
      savedChunks: 0,
      storageError: false,
    };
    // 在请求麦克风之前锁定归属；后续分片、ASR、停止请求都只认这个 context。
    captureContextRef.current = context;
    recordingRef.current = true;
    capturePhaseRef.current = "requesting";
    setCapturePhase("requesting");
    setError(null);
    setNotice(hasNativeBackgroundRecorder() ? "正在启动原生后台保活录音服务…" : "正在请求麦克风权限…");
    hapticStartRecord();

    // Android 原生前台保活录音分支（切后台、锁屏、拍板书不中断 + 通知栏常驻计时与快捷「记疑问」）
    const nativePlugin = getBackgroundRecorderPlugin();
    if (nativePlugin) {
      try {
        const cached = sessions.find((item) => item.id === sessionId);
        const queueEnd = await queuedAudioEnd(sessionId);
        let latest = cached;
        if (isOnline()) {
          const controller = new AbortController();
          const timeout = window.setTimeout(() => controller.abort(), 3000);
          try {
            latest = await typedCall<SessionSummary>(`/sessions/${sessionId}`, { signal: controller.signal });
          } catch {
            /* keep local timeline */
          } finally {
            window.clearTimeout(timeout);
          }
        }
        if (context.cancelled || captureContextRef.current !== context) return;
        context.offsetMs = Math.max(queueEnd, latest?.audioEndMs ?? latest?.durationMs ?? 0);

        const started = await nativePlugin.start({
          sessionId,
          courseName: latest?.courseName || cached?.courseName || "今日课堂",
          sessionTitle: latest?.title || cached?.title || "课堂录音",
          offsetMs: context.offsetMs,
        });
        if (context.cancelled || captureContextRef.current !== context) {
          void nativePlugin.stop().catch(() => null);
          return;
        }
        nativeBgActiveRef.current = true;
        setNativeBgActive(true);
        nativeElapsedMsRef.current = 0;
        nativeAmpRef.current = 0.06;
        startedAtRef.current = Date.now();
        capturePhaseRef.current = "recording";
        setCapturePhase("recording");
        setElapsed(0);
        setCaptions([]);
        setInterimCaption("");
        const activeMeta = sessions.find((s) => s.id === sessionId);
        globalRecorder.syncExternalRecorder({
          status: "recording",
          sessionId,
          sessionTitle: activeMeta?.title || "随堂录音",
          courseName: activeMeta?.courseName || "未分配课程",
          mode: "capture",
          returnHref: `/capture?sessionId=${encodeURIComponent(sessionId)}`,
          elapsedMs: 0,
        });
        setNotice(
          started?.notificationsGranted === false
            ? "已开启原生后台保活录音（切后台/锁屏/拍板书不中断）；开启通知权限后可在通知栏查看计时与快捷记疑问。"
            : "已开启原生后台保活录音：切后台、锁屏或拍板书均不中断，可在通知栏一键「记疑问」。",
        );
        return;
      } catch (caught) {
        if (context.cancelled || captureContextRef.current !== context) return;
        nativeBgActiveRef.current = false;
        setNativeBgActive(false);
        recordingRef.current = false;
        captureContextRef.current = null;
        capturePhaseRef.current = "error";
        setCapturePhase("error");
        setNotice(null);
        setError(
          caught instanceof Error
            ? new ApiError("MICROPHONE_DENIED", `后台录音服务启动失败：${caught.message}`, 0)
            : new ApiError("MICROPHONE_DENIED", "后台录音服务启动失败，请在系统权限中允许麦克风。", 0),
        );
        return;
      }
    }

    let stream: MediaStream | null = null;
    try {
      stream = await requestMicrophoneStream();
      if (context.cancelled || captureContextRef.current !== context || !recordingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const cached = sessions.find((item) => item.id === sessionId);
      const queueEnd = await queuedAudioEnd(sessionId);
      let latest = cached;
      if (isOnline()) {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 3000);
        try {
          latest = await typedCall<SessionSummary>(`/sessions/${sessionId}`, { signal: controller.signal });
        } catch {
          // Keep the locally known timeline if the API is temporarily unreachable.
        } finally {
          window.clearTimeout(timeout);
        }
      }
      if (context.cancelled || captureContextRef.current !== context) return;
      context.offsetMs = Math.max(queueEnd, latest?.audioEndMs ?? latest?.durationMs ?? 0);
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtor();
      audioContextRef.current = audioContext;
      if (audioContext.state === "suspended") await audioContext.resume();
      if (context.cancelled || captureContextRef.current !== context) return;
      sampleRateRef.current = audioContext.sampleRate;

      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyserRef.current = analyser;
      source.connect(analyser);

      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      processor.onaudioprocess = handleAudioProcess;
      source.connect(processor);
      if (typeof audioContext.createGain === "function") {
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(audioContext.destination);
      } else {
        processor.connect(audioContext.destination);
      }

      sampleChunksRef.current = [];
      sentSamplesRef.current = 0;
      totalSamplesRef.current = 0;
      pendingSpeechRef.current = [];
      startedAtRef.current = Date.now();
      capturePhaseRef.current = "recording";
      setCapturePhase("recording");
      setElapsed(0);
      setCaptions([]);
      setInterimCaption("");
      setNotice(null);
      if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
        const lockApi = (navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        }).wakeLock;
        void lockApi?.request("screen").then((sentinel) => {
          wakeLockRef.current = sentinel;
        }).catch(() => null);
      }
      connectAsr(context.sessionId);
    } catch (caught) {
      stream?.getTracks().forEach((track) => track.stop());
      if (context.cancelled || captureContextRef.current !== context) {
        return;
      }
      releaseAudioResources();
      captureContextRef.current = null;
      capturePhaseRef.current = "error";
      setCapturePhase("error");
      setNotice(null);
      setError(
        caught instanceof Error
          ? new ApiError(
              "MICROPHONE_DENIED",
              `无法访问麦克风：${caught.message}。请在系统应用权限中允许麦克风；相册、课件与离线队列仍可用。`,
              0,
            )
          : new ApiError(
              "MICROPHONE_DENIED",
              "无法访问麦克风，请在系统应用权限中允许麦克风；其他采集能力仍可用。",
              0,
            ),
      );
    }
  };

  const stopRecording = async (reason: "user" | "switch" | "leave" = "user") => {
    if (capturePhaseRef.current === "requesting") {
      cancelPending();
      return;
    }
    if (capturePhaseRef.current !== "recording" && capturePhaseRef.current !== "interrupted") {
      return;
    }

    // 原生后台保活录音期间离开页面（切换到笔记/AI助教/课表）：保持后台录音不中断，仅在用户主动停止或切课时结束
    if (nativeBgActiveRef.current) {
      if (reason === "leave") {
        return;
      }
      const context = captureContextRef.current;
      const sessionId = context?.sessionId ?? activeIdRef.current;
      capturePhaseRef.current = "stopping";
      setCapturePhase("stopping");
      hapticStopRecord();
      setNotice("正在结束后台保活录音并保存音频…");
      const nativePlugin = getBackgroundRecorderPlugin();
      if (nativePlugin) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, 3500);
          nativeStopResolverRef.current = finish;
          void nativePlugin.stop().catch(() => finish());
        });
        nativeStopResolverRef.current = null;
        await syncNativePending(nativePlugin, context);
      }
      globalRecorder.clearExternalRecorder();
      await finalizeNativeSessionUi(sessionId, context?.savedChunks ?? 1);
      return;
    }

    // Web 端用户切去其它页面浏览时，将实时麦克风流无缝移交全局灵动岛录音条继续录课，不再静默掐断！
    if (
      reason === "leave" &&
      capturePhaseRef.current === "recording" &&
      streamRef.current &&
      streamRef.current.getTracks().some((t) => t.readyState === "live")
    ) {
      const context = captureContextRef.current;
      const liveStream = streamRef.current;
      streamRef.current = null; // 保留麦克风轨不被 releaseAudioResources 停止
      recordingRef.current = false;
      releaseAudioResources();
      const handoffSessionId = context?.sessionId ?? activeIdRef.current;
      const handoffElapsed = Math.max(0, Date.now() - startedAtRef.current);
      const handoffOffset = (context?.offsetMs ?? 0) + handoffElapsed;
      const activeMeta = sessions.find((s) => s.id === handoffSessionId);
      try {
        await flushChunk(context);
      } catch {
        // ignore final local chunk error during handoff
      }
      try {
        await audioContextRef.current?.close();
      } catch {
        /* ignore */
      }
      audioContextRef.current = null;
      captureContextRef.current = null;
      capturePhaseRef.current = "idle";
      if (handoffSessionId) {
        void globalRecorder.adoptWebRecording({
          sessionId: handoffSessionId,
          sessionTitle: activeMeta?.title || "随堂录音",
          courseName: activeMeta?.courseName || "未分配课程",
          mode: "capture",
          returnHref: `/capture?sessionId=${encodeURIComponent(handoffSessionId)}`,
          stream: liveStream,
          elapsedMs: handoffElapsed,
          offsetMs: handoffOffset,
        });
      } else {
        liveStream.getTracks().forEach((t) => t.stop());
      }
      return;
    }

    const context = captureContextRef.current;
    recordingRef.current = false;
    capturePhaseRef.current = "stopping";
    setCapturePhase("stopping");
    setLevel(0);
    hapticStopRecord();
    releaseAudioResources();
    setAsrState("idle");

    // 本地采集停止与网络同步分别反馈，避免“停止成功”被误读成“已上传”。
    setNotice("本地录音已停止，正在保存最后一片…");
    try {
      await flushChunk(context);
      await Promise.allSettled([...pendingAudioWrites.current]);
    } catch (caught) {
      setError(toApiError(caught));
    }
    try {
      await audioContextRef.current?.close();
    } catch {
      /* context may already be closed */
    }
    audioContextRef.current = null;

    const sessionId = context?.sessionId ?? "";
    let ended = true;
    if (sessionId) {
      try {
        await typedCall(`/sessions/${sessionId}`, {
          method: "PATCH",
          body: JSON.stringify({ endedAt: new Date().toISOString() }),
        });
        if (isOnline()) {
          await syncOutbox().catch(() => null);
        }
        await loadSessionAudioDetail(sessionId);
        await loadSessions();
      } catch {
        ended = false;
        /* 已采集分片仍在本地队列，不因结束时间同步失败而丢弃 */
      }
    }
    captureContextRef.current = null;
    capturePhaseRef.current = "idle";
    setCapturePhase("idle");
    setNotice(
      context?.storageError
        ? "部分录音未能写入本地存储，请查看错误提示。"
        : !context?.savedChunks
          ? "录音已结束，本次没有可保存的音频分片。"
          : ended
            ? "录音已保存到本机，分片同步后可回放。"
            : "录音分片已保存在本机，结束时间等待同步。",
    );
  };

  const stopOnLeave = useRef(stopRecording);
  stopOnLeave.current = stopRecording;
  useEffect(() => () => { void stopOnLeave.current("leave"); }, []);

  useEffect(() => {
    const onBeforeBack = (event: Event) => {
      if (nativeBgActiveRef.current && capturePhaseRef.current === "recording") {
        // 原生后台保活服务允许直接返回其他页面继续录课，无需强制打断
        setNotice("录音已在后台保活继续，可随时从通知栏返回或快捷记疑问。");
        return;
      }
      const phase = capturePhaseRef.current;
      if (phase === "recording" || phase === "requesting" || phase === "interrupted" || phase === "stopping") {
        event.preventDefault();
        if (phase === "recording" || phase === "requesting" || phase === "interrupted") {
          void stopOnLeave.current("user");
          setNotice("已停止并保存当前录音；再次点击返回即可离开录音页面。");
        }
        return;
      }
      if (sessionPickerOpen) {
        event.preventDefault();
        setSessionPickerOpen(false);
      }
    };
    window.addEventListener("scholarpulse:before-back", onBeforeBack);
    return () => window.removeEventListener("scholarpulse:before-back", onBeforeBack);
  }, [sessionPickerOpen]);

  const processPhotoFile = async (file: File, ownerSessionId: string) => {

    if (!ownerSessionId) {
      setError(new ApiError("NO_SESSION", "请先选择或创建课堂。", 400));
      return;
    }
    setError(null);
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 初始化失败");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const verdict = assessImage(canvas);
    const { detectBoardCorners, inspectBoardImage } = await import("@/lib/board-enhance");
    const boardStats = inspectBoardImage(canvas);
    const autoCorners = detectBoardCorners(canvas);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("图像编码失败");
    const url = URL.createObjectURL(blob);
    const glarePct = Math.round(boardStats.glareRatio * 100);
    setPhoto({
      blob,
      url,
      warning:
        verdict.verdict === "pass"
          ? glarePct >= 5
            ? `检测到板面局部反光（约 ${glarePct}%），建议一键去反光或透视拉平。`
            : null
          : verdict.message,
      verdict: verdict.verdict,
      capturedAtMs: captureContextRef.current ? audioElapsedMs() : 0,
      // 预览、压缩与上传都使用拍照开始时的课堂，而不是当前下拉框。
      sessionId: ownerSessionId,
      sourceCanvas: canvas,
      corners: autoCorners,
      enhanceMode: "original",
      appliedEnhanceLabel: null,
      glarePercent: glarePct,
    });
    setNotice(
      verdict.verdict === "pass"
        ? "已读取板书照片，支持四角透视拉平与黑白板去反光增强。"
        : `拍摄质量提示：${verdict.message}`,
    );
  };

  const applyQuickBoardEnhance = async (mode: BoardEnhanceMode) => {
    if (!photo?.sourceCanvas || boardEnhancing) return;
    setBoardEnhancing(true);
    setError(null);
    try {
      const { DEFAULT_BOARD_CORNERS, processBoardRectifyAndEnhance } = await import("@/lib/board-enhance");
      const targetCorners = mode === "original" ? DEFAULT_BOARD_CORNERS : photo.corners ?? DEFAULT_BOARD_CORNERS;
      const res = await processBoardRectifyAndEnhance({
        sourceCanvas: photo.sourceCanvas,
        corners: targetCorners,
        mode,
      });
      hapticSuccess();
      const verdict = assessImage(res.canvas);
      const nextUrl = URL.createObjectURL(res.blob);
      const modeLabel =
        res.appliedMode === "whiteboard"
          ? "白板去反光增强"
          : res.appliedMode === "blackboard"
            ? "黑板去反光提亮"
            : mode === "original"
              ? null
              : "透视拉平";
      setPhoto((prev) =>
        prev
          ? {
              ...prev,
              blob: res.blob,
              url: nextUrl,
              verdict: modeLabel && verdict.blurScore >= 60 ? "pass" : verdict.verdict,
              warning:
                modeLabel && verdict.blurScore >= 60
                  ? null
                  : verdict.verdict === "pass"
                    ? null
                    : verdict.message,
              enhanceMode: mode,
              appliedEnhanceLabel: modeLabel,
            }
          : null,
      );
      setNotice(modeLabel ? `已完成端侧「${modeLabel}」，公式字迹更清晰。` : "已恢复原始拍摄画面。");
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBoardEnhancing(false);
    }
  };

  const openCamera = async () => {
    vibrate(8);
    const ownerSessionId = activeIdRef.current;
    if (!ownerSessionId) {
      setError(new ApiError("NO_SESSION", "请先选择或创建课堂。", 400));
      return;
    }
    if (isNative()) {
      try {
        localStorage.setItem(
          accountStorageKey(PENDING_CAMERA_KEY),
          JSON.stringify({ sessionId: ownerSessionId, at: Date.now() }),
        );
      } catch {
        /* 存储不可用时仍可完成本次相机调用 */
      }
    }
    const result = await capturePhoto(fileInputRef.current);
    if (isNative()) {
      try {
        localStorage.removeItem(accountStorageKey(PENDING_CAMERA_KEY));
      } catch {
        /* ignore */
      }
    }
    // 用户取消相机/文件选择时不自动再次弹出选择器，也不创建空任务。
    if (result.status === "cancelled") return;
    if (result.status === "denied") {
      setError(
        new ApiError(
          "CAMERA_PERMISSION_DENIED",
          "相机权限被拒绝。请到系统应用权限中开启相机，或改用「传课件」。",
          403,
        ),
      );
      return;
    }
    if (result.status === "unavailable") {
      setError(new ApiError("CAMERA_UNAVAILABLE", `相机不可用：${result.message}`, 0));
      return;
    }
    if (result.status === "error") {
      setError(new ApiError("CAMERA_ERROR", `相机调用失败：${result.message}`, 0));
      return;
    }
    try {
      await processPhotoFile(
        new File([result.blob], "capture.jpg", { type: result.blob.type || "image/jpeg" }),
        ownerSessionId,
      );
      if (result.source === "input") setNotice("使用文件选择：已读取所选图片。");
    } catch (caught) {
      setError(toApiError(caught));
    }
  };

  // Android 相机外部 Activity 导致重建时，把恢复结果归回拍照开始时的课堂。
  useEffect(() => {
    const restore = (payload: { pluginId?: string; data?: Record<string, unknown> }) => {
      if (payload?.pluginId !== "Camera") return;
      let pending: { sessionId?: string; at?: number } | null = null;
      try {
        const raw = localStorage.getItem(accountStorageKey(PENDING_CAMERA_KEY));
        pending = raw ? (JSON.parse(raw) as { sessionId?: string }) : null;
      } catch {
        pending = null;
      }
      if (!pending?.sessionId) return;
      const data = payload.data ?? {};
      const uri =
        typeof data.webPath === "string"
          ? data.webPath
          : typeof data.path === "string"
            ? data.path
            : "";
      try {
        localStorage.removeItem(accountStorageKey(PENDING_CAMERA_KEY));
      } catch {
        /* ignore */
      }
      if (!uri) {
        setNotice("相机结果恢复失败，请重新拍摄。");
        return;
      }
      const ownerSessionId = pending.sessionId;
      void fetch(uri)
        .then((response) => {
          if (!response.ok) throw new Error(`读取照片失败：HTTP ${response.status}`);
          return response.blob();
        })
        .then((blob) =>
          processPhotoFile(
            new File([blob], "capture-restored.jpg", { type: blob.type || "image/jpeg" }),
            ownerSessionId,
          ),
        )
        .catch((caught) => setError(toApiError(caught)));
    };

    const onRestored = (event: Event) => {
      restore((event as CustomEvent).detail as { pluginId?: string; data?: Record<string, unknown> });
    };
    window.addEventListener("scholarpulse:app-restored", onRestored);
    try {
      const last = sessionStorage.getItem(accountStorageKey("scholarpulse:last-restored"));
      if (last) {
        sessionStorage.removeItem(accountStorageKey("scholarpulse:last-restored"));
        restore(JSON.parse(last) as { pluginId?: string; data?: Record<string, unknown> });
      } else {
        const raw = localStorage.getItem(accountStorageKey(PENDING_CAMERA_KEY));
        if (raw) {
          const pending = JSON.parse(raw) as { at?: number };
          if (!pending.at || Date.now() - pending.at > 30 * 60_000) {
            localStorage.removeItem(accountStorageKey(PENDING_CAMERA_KEY));
          } else {
            setNotice("上次相机操作未完成；如照片已返回会自动恢复，否则请重新拍摄。");
          }
        }
      }
    } catch {
      /* ignore malformed restore state */
    }
    return () => window.removeEventListener("scholarpulse:app-restored", onRestored);
    // processPhotoFile 使用 ref 与稳定 setter，挂载时的闭包足以处理一次恢复结果。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 后台/相机切换：原生前台保活录音下绝不中断；浏览器 Web Audio 模式下保留已录分片并检测恢复。
  useEffect(() => {
    const markInterrupted = () => {
      if (nativeBgActiveRef.current) {
        // Android 原生 ForegroundService(microphone) 保活中：切后台、锁屏、打开相机拍板书均持续录音
        return;
      }
      if (capturePhaseRef.current !== "recording") return;
      capturePhaseRef.current = "interrupted";
      setCapturePhase("interrupted");
      setNotice("应用进入后台或相机切换，录音可能已中断；已录分片会保留。");
      vibrate(6);
    };
    const resumeOrStop = () => {
      const nativePlugin = getBackgroundRecorderPlugin();
      if (nativePlugin) {
        void (async () => {
          try {
            const status = await nativePlugin.getStatus();
            const synced = await syncNativePending(nativePlugin, captureContextRef.current);
            if (status?.active) {
              nativeElapsedMsRef.current = status.elapsedMs ?? nativeElapsedMsRef.current;
              setElapsed(nativeElapsedMsRef.current);
              if (synced.doubts > 0) {
                setNotice(`回到课堂：已同步通知栏新增的 ${synced.doubts} 条疑问，后台录音持续进行中。`);
              }
            } else if (nativeBgActiveRef.current) {
              const sid = captureContextRef.current?.sessionId ?? activeIdRef.current;
              await finalizeNativeSessionUi(sid, (captureContextRef.current?.savedChunks ?? 0) + synced.segments);
            }
          } catch {
            /* ignore */
          }
        })();
        if (nativeBgActiveRef.current) return;
      }
      if (capturePhaseRef.current !== "interrupted") return;
      void (async () => {
        const audio = audioContextRef.current;
        if (audio && audio.state === "suspended") {
          try {
            await audio.resume();
          } catch {
            /* 恢复失败时按中断处理 */
          }
        }
        const track = streamRef.current?.getAudioTracks()[0];
        if (track?.readyState === "live" && audio?.state === "running") {
          capturePhaseRef.current = "recording";
          setCapturePhase("recording");
          setNotice("已回到前台，录音继续；中断期间不计入录音时长。");
        } else {
          setNotice("录音已在后台中断，正在保存已采集分片…");
          void stopRecording();
        }
      })();
    };
    const onActive = (event: Event) => {
      const isActive = (event as CustomEvent).detail?.isActive !== false;
      if (isActive) resumeOrStop();
      else markInterrupted();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") markInterrupted();
      else resumeOrStop();
    };
    window.addEventListener("scholarpulse:app-active", onActive);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("scholarpulse:app-active", onActive);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // stopRecording 读取 ref 与稳定 setter，挂载时闭包足以处理一次中断恢复。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    event.target.value = "";
    if (!file) return;
    const ownerSessionId = activeIdRef.current;
    if (!ownerSessionId) {
      setError(new ApiError("NO_SESSION", "请先选择或创建课堂，再拍摄板书。", 400));
      return;
    }
    try {
      await processPhotoFile(file, ownerSessionId);
    } catch (caught) {
      setError(toApiError(caught));
    }
  };

  const uploadPhoto = async () => {
    if (!photo) return;
    const sessionId = photo.sessionId;
    setUploadingPhoto(true);
    setError(null);
    try {
      if (photo.verdict !== "pass") recordOverride();
      const result = await enqueueCapture({
        sessionId,
        kind: "snapshot",
        endpoint: `/sessions/${sessionId}/snapshot`,
        blob: photo.blob,
        filename: "snapshot.jpg",
        payload: {
          capturedAtMs: Math.max(0, Math.round(photo.capturedAtMs)),
          sourceType: "board",
          qualityOverride: photo.verdict !== "pass",
        },
      });
      const message = queueMessage(result);
      if (message?.tone === "warn") {
        setError(new ApiError("INVALID_MEDIA_FORMAT", message.text, 415));
        return;
      }
      if (message) setNotice(message.text);
      setPhoto(null);
      await refreshQueue();
      if (isOnline()) void syncOutbox();
    } finally {
      setUploadingPhoto(false);
    }
  };

  const markDoubt = async () => {
    if (!activeIdRef.current) {
      setError(new ApiError("NO_SESSION", "请先选择或创建课堂。", 400));
      return;
    }
    vibrate(8);
    if (nativeBgActiveRef.current) {
      const nativePlugin = getBackgroundRecorderPlugin();
      if (nativePlugin) {
        try {
          await nativePlugin.markDoubt({ label: "课堂疑问" });
          return;
        } catch {
          /* 回退到本地直接入队 */
        }
      }
    }
    const atMs = captureContextRef.current ? audioElapsedMs() : Math.max(0, elapsed);
    try {
      const result = await enqueueCapture({
        sessionId: activeIdRef.current,
        kind: "doubt",
        endpoint: `/sessions/${activeIdRef.current}/doubt-marker`,
        payload: { atMs: Math.round(atMs), label: "课堂疑问", note: "" },
      });
      const message = queueMessage(result);
      if (message) setNotice(`已在 ${formatClock(atMs)} 记录疑问。${message.text}`);
      await refreshQueue();
      if (isOnline()) {
        await syncOutbox().catch(() => null);
      }
      setDoubtRefresh((value) => value + 1);
    } catch (caught) {
      setError(toApiError(caught));
    }
  };

  const uploadPpt = async (file: File) => {
    const sessionId = (await ensureActiveSession()) ?? "";
    if (!sessionId) {
      return;
    }
    const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    const isPptOffice = /\.(ppt|pptx)$/i.test(file.name);
    if (!isPdf && !isPptOffice) {
      setError(new ApiError("INVALID_MEDIA_FORMAT", "课件仅支持 .ppt、.pptx 或 .pdf 文件。", 415));
      return;
    }
    lastPptRef.current = file;
    setPptAllFailed(false);
    setError(null);

    if (isPptOffice) {
      setPptUploading(true);
      setNotice(`正在上传并分析课件 ${file.name}…`);
      try {
        const form = new FormData();
        form.append("file", file);
        form.append("session_id", sessionId);
        const created = await typedCallRaw<{ id: string; pageCount: number }>("/courseware", {
          method: "POST",
          body: form,
        });
        await typedCall(`/courseware/${encodeURIComponent(created.data.id)}/analyze`, {
          method: "POST",
          body: JSON.stringify({ saveToNotes: true }),
        });
        await loadSessions();
        setNotice(`课件已存入「课件仓库」并提炼 ${created.data.pageCount} 页知识点至本课堂笔记。`);
      } catch (caught) {
        setError(toApiError(caught));
        setPptAllFailed(true);
      } finally {
        setPptUploading(false);
      }
      return;
    }

    if (!isOnline()) {
      const result = await enqueueCapture({
        sessionId,
        kind: "ppt",
        endpoint: `/sessions/${sessionId}/ppt-upload`,
        blob: file,
        filename: file.name,
        payload: {},
      });
      const message = queueMessage(result);
      if (message?.tone === "warn") {
        setError(new ApiError("INVALID_MEDIA_FORMAT", message.text, 415));
        return;
      }
      setNotice("当前离线：PPT 已入队，恢复网络后自动上传并解析。");
      await refreshQueue();
      return;
    }

    setPptUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const accepted = await typedCallRaw<{ jobId: string; status: string; percent: number }>(
        `/sessions/${sessionId}/ppt-upload/async`,
        { method: "POST", body: form },
      );
      fallbackJobRef.current = null;
      setJobFallback(null);
      setJobId(accepted.data.jobId);
      setNotice("PPT 已提交解析任务，进度通过 SSE 推送。");
    } catch (caught) {
      setError(toApiError(caught));
      setPptAllFailed(true);
    } finally {
      setPptUploading(false);
    }
  };

  const retryPpt = () => {
    if (lastPptRef.current) void uploadPpt(lastPptRef.current);
  };

  const importAudioFile = async (file: File) => {
    const sessionId = (await ensureActiveSession()) ?? "";
    if (!sessionId) {
      return;
    }
    setAudioImporting(true);
    setError(null);
    setNotice(`正在解码音频 ${file.name} 并分段转写…`);
    try {
      const existingEndMs = sessionSegments.reduce((max, item) => Math.max(max, item.endMs || 0), 0);
      const { decodeAudioToWavChunks } = await import("@/lib/audio");
      const chunks = await decodeAudioToWavChunks(file, 25);
      let uploaded = 0;
      for (const chunk of chunks) {
        const form = new FormData();
        form.append("audio", chunk.blob, `import-${uploaded}.wav`);
        form.append("start_ms", String(existingEndMs + chunk.startMs));
        form.append("end_ms", String(existingEndMs + chunk.endMs));
        await typedCallRaw(`/sessions/${sessionId}/audio-chunk`, {
          method: "POST",
          body: form,
        });
        uploaded += 1;
        setNotice(`音频转写导入中：已完成 ${uploaded} / ${chunks.length} 段…`);
      }
      await loadSessionAudioDetail(sessionId);
      await loadSessions();
      setNotice(`已导入 ${uploaded} 段音频，可直接点击「智能分解为笔记」。`);
    } catch (caught) {
      setError(toApiError(caught));
      setNotice(null);
    } finally {
      setAudioImporting(false);
    }
  };

  const handleDecomposeTranscript = async () => {
    const sessionId = (await ensureActiveSession()) ?? "";
    if (!sessionId) {
      return;
    }
    setDecomposing(true);
    setError(null);
    try {
      const result = await typedCall<TranscriptDecomposeResult>(`/sessions/${sessionId}/decompose`, {
        method: "POST",
        body: JSON.stringify({
          transcript: transcriptDraft.trim(),
        }),
      });
      setDecomposeResult(result);
      await loadSessions();
      setNotice(
        result.createdCount > 0
          ? `已将课堂转写智能分解为 ${result.createdCount} 条结构化笔记，同步写入当前课堂。`
          : "已完成分析，可补充或录音更多文字后再次分解。",
      );
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setDecomposing(false);
    }
  };

  const latestSession = sessions.find((item) => item.id === activeId);
  const meetingMode = meetingRequested || latestSession?.sessionMode === "meeting";
  const meetingHref = activeId ? `/meetings?id=${encodeURIComponent(activeId)}` : "/meetings";
  const jobPercent = jobStream.state.progress?.percent ?? jobFallback?.percent ?? 0;
  const jobStatus = jobStream.state.progress?.status ?? jobFallback?.status ?? jobStream.state.phase;
  const pptPartial = jobStatus === "partial";
  const pptFailed = pptAllFailed || jobStatus === "failed";

  const showSyncPanel = queue.pending + queue.failed > 0 || hadOutboxActivity;

  const copyTranscriptText = () => {
    const content = transcriptDraft.trim() || captions.join("\n").trim();
    if (!content) return;
    void navigator.clipboard.writeText(content).then(() => {
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1800);
    });
  };

  const handleGenerateSessionFlashcards = async () => {
    const sid = activeIdRef.current;
    if (!sid || generatingFlashcards) return;
    setGeneratingFlashcards(true);
    setError(null);
    try {
      const cards = await typedCall<Array<{ id: string }>>(`/sessions/${encodeURIComponent(sid)}/flashcards/generate`, {
        method: "POST",
        body: JSON.stringify({ maxCards: 8 }),
      });
      setGeneratedFlashcardsCount(cards.length);
      setNotice(`已从当前课堂提炼 ${cards.length} 张闪卡，已按课程归档至闪卡仓库。`);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setGeneratingFlashcards(false);
    }
  };

  const confirmDeleteAudioSegment = async () => {
    if (!activeIdRef.current) return;
    const sid = activeIdRef.current;
    if (deleteAllAudioOpen) {
      await typedCall(`/sessions/${encodeURIComponent(sid)}/audio-segments`, {
        method: "DELETE",
      });
      setSessionSegments([]);
      setMergedAudioUrl(null);
      setDeleteAllAudioOpen(false);
      setTranscriptDirty(false);
      await loadSessions();
      setNotice("已删除本节整段课堂录音。");
      return;
    }
    if (!deleteSegmentTarget) return;
    await typedCall(`/sessions/${encodeURIComponent(sid)}/audio-segments/${encodeURIComponent(deleteSegmentTarget.id)}`, {
      method: "DELETE",
    });
    setSessionSegments((prev) => prev.filter((s) => s.id !== deleteSegmentTarget.id));
    setTranscriptDirty(false);
    await loadSessions();
    setNotice("已删除该段录音及关联索引。");
  };

  const confirmDeleteActiveSession = async () => {
    const sid = activeIdRef.current;
    if (!sid) return;
    await typedCall(`/sessions/${encodeURIComponent(sid)}`, { method: "DELETE" });
    const remaining = sessions.filter((s) => s.id !== sid);
    setSessions(remaining);
    void writeSessionsCache(remaining);
    const nextId = remaining[0]?.id ?? "";
    activeIdRef.current = nextId;
    setActiveId(nextId);
    bindEdgeSession(nextId);
    setDecomposeResult(null);
    setGeneratedFlashcardsCount(null);
    setNotice("已永久删除该课堂及关联笔记与录音。");
  };

  return (
    <AppShell
      active="capture"
      title={meetingMode ? "会议录音" : "课堂录音"}
      mobileBack={{ href: "/", label: "首页" }}
    >
      <ErrorRouting error={error ?? queueFailure} onRetry={() => void handleSync()} />
      {notice ? (
        <div
          data-testid="capture-notice"
          className="liquid-glass-banner mb-4 rounded-2xl border-emerald-300/60 bg-emerald-50/75 px-4 py-2.5 text-[12px] text-emerald-700"
        >
          {notice}
        </div>
      ) : null}

      {(!queue.online && (recording || queue.pending + queue.failed > 0)) || queue.pending + queue.failed > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="offline-badge">
          <span
            className={cn(
              "liquid-glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium",
              queue.online ? "text-fg" : "border-amber-300/70 bg-amber-50/85 text-amber-800",
            )}
          >
            <CloudOff className="h-3.5 w-3.5" />
            {queue.online ? "同步中" : "离线暂存"} · {queue.pending + queue.failed} 项待传
          </span>
        </div>
      ) : null}

      {cachedSessionsAt ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-3 py-1 text-[11px] text-warning"
            data-testid="offline-sessions-cache"
          >
            <CloudOff className="h-3 w-3" />
            离线缓存 · {formatDateTime(new Date(cachedSessionsAt).toISOString())}
          </span>
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        data-testid="photo-input"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(event) => void handlePhoto(event)}
        className="hidden"
      />
      <input
        ref={pptInputRef}
        data-testid="ppt-input"
        type="file"
        accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadPpt(file);
        }}
      />
      <input
        ref={audioImportRef}
        data-testid="audio-import-input"
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.webm,.flac"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importAudioFile(file);
        }}
      />

      <section
        className={cn(
          "liquid-glass-card relative mb-4 min-w-0 rounded-2xl px-3.5 py-2.5",
          sessionPickerOpen ? "z-50" : "z-10",
        )}
        data-testid="capture-context"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            {sessions.length > 0 ? (
              <>
                <button
                  type="button"
                  disabled={captureBusy}
                  aria-expanded={sessionPickerOpen}
                  onClick={() => setSessionPickerOpen((prev) => !prev)}
                  data-testid="capture-session-picker"
                  aria-label="点击切换或进入课堂"
                  className="flex min-h-[42px] w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-surface/80 px-3 text-left transition hover:bg-surface disabled:opacity-50 dark:border-white/12 dark:bg-white/[0.06]"
                >
                  <span className="truncate text-[13.5px] font-medium text-fg" data-testid="capture-context-title">
                    {latestSession ? `${latestSession.courseName} · ${latestSession.title}` : "选择或新建课堂"}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-primary">
                    切换 ({sessions.length})
                    <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", sessionPickerOpen && "rotate-90")} />
                  </span>
                </button>
                {sessionPickerOpen ? (
                  <>
                    <div
                      aria-hidden
                      className="fixed inset-0 z-30"
                      onClick={() => setSessionPickerOpen(false)}
                    />
                    <div
                      role="menu"
                      data-testid="session-picker-dialog"
                      className="absolute left-0 top-full z-40 mt-2 w-full min-w-[260px] max-w-[340px] overflow-hidden rounded-[20px] bg-white p-1.5 shadow-[0_12px_36px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 dark:bg-slate-900 dark:ring-white/15"
                    >
                      <div className="max-h-64 space-y-0.5 overflow-y-auto [scrollbar-width:thin]" data-testid="capture-sessions-list">
                        {sessions.map((item) => {
                          const isActive = item.id === activeId;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              data-testid={`capture-session-card-${item.id}`}
                              onClick={() => {
                                void selectSession(item.id);
                                setSessionPickerOpen(false);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition",
                                isActive
                                  ? "bg-slate-100/90 font-medium text-primary dark:bg-white/10"
                                  : "text-fg hover:bg-slate-100/70 dark:hover:bg-white/10",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-medium">
                                  {item.courseName} · {item.title}
                                </p>
                                <p className="mt-0.5 text-[10.5px] text-fg-subtle">
                                  {formatDateTime(item.startedAt)}
                                </p>
                              </div>
                              <span className="shrink-0 text-[11px] text-fg-subtle">
                                {isActive ? "✓" : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-1 border-t border-stroke/45 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSessionPickerOpen(false);
                            setCourseName("");
                            setTitle("");
                            setError(null);
                            setShowCreate(true);
                          }}
                          className="flex w-full items-center justify-center gap-1 rounded-xl py-2 text-[12.5px] font-medium text-primary hover:bg-primary/8"
                        >
                          + 新建课堂
                        </button>
                      </div>
                    </div>
                  </>
                ) : null}
              </>
            ) : (
              <p className="truncate text-[13.5px] font-medium text-fg" data-testid="capture-context-title">
                {loading ? "正在加载课堂…" : "今日课堂（点击录制后自动创建）"}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCourseName("");
                setTitle("");
                setError(null);
                setShowCreate(true);
              }}
              data-testid="capture-create-open"
              className="liquid-glass-action !min-h-[38px] !px-3 !text-[12px]"
            >
              + 新建
            </button>
            {activeId ? (
              <Link
                href={meetingMode ? meetingHref : buildSessionLink(activeId)}
                aria-disabled={captureBusy}
                onClick={(event) => {
                  if (captureBusy) {
                    event.preventDefault();
                    setNotice("录音正在进行中，可点击底部导航或先停止保存后再查看完整笔记。");
                  }
                }}
                className={cn(
                  "liquid-glass-action !min-h-[38px] !px-3 !text-[12px]",
                  captureBusy && "opacity-55",
                )}
              >
                {meetingMode ? "整理纪要" : "看笔记"}
              </Link>
            ) : null}
            {activeId && !recording ? (
              <button
                type="button"
                data-testid="capture-session-delete"
                aria-label="删除当前课堂"
                onClick={() => setDeleteSessionOpen(true)}
                className="liquid-glass-action !min-h-[38px] !px-2.5 text-fg-subtle hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        {recording || capturePhase === "requesting" ? (
          <p className="mt-1.5 text-[11px] font-medium text-warning" data-testid="capture-switch-hint">
            切换课堂将先自动保存当前录音；切去首页/课表/笔记时会由悬浮录音条持续保活。
          </p>
        ) : null}
        {globalRecorder.status !== "idle" && !globalRecorder.isExternal && globalRecorder.mode === "capture" ? (
          <div
            data-testid="capture-global-handoff-banner"
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-semibold text-rose-700 dark:text-rose-300">
                  正在跨页持续录音 · {formatClock(globalRecorder.elapsedMs)}
                </p>
                <p className="truncate text-[11px] text-fg-muted">
                  {globalRecorder.courseName} · {globalRecorder.sessionTitle}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const sid = globalRecorder.sessionId || activeId;
                  await globalRecorder.stopRecording();
                  if (sid) {
                    setActiveId(sid);
                    await loadSessionAudioDetail(sid);
                    await loadSessions();
                  }
                  setNotice("跨页录音已安全结束并保存。");
                }}
                className="pressable inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-rose-600 px-3 text-[12px] font-semibold text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>停止并保存</span>
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <div className="grid gap-5 pb-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <section className="liquid-glass-card p-5 sm:p-6" data-testid="capture-primary">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-surface/85 px-3 py-1 dark:bg-white/10">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    recording ? "animate-pulse bg-rose-500" : "bg-emerald-500",
                  )}
                />
                <span className="text-[12px] font-medium text-fg" data-testid="capture-status-label">
                  {capturePhase === "requesting"
                    ? "等待麦克风授权"
                    : capturePhase === "recording"
                      ? "正在录音"
                      : capturePhase === "stopping"
                        ? "正在保存…"
                        : capturePhase === "interrupted"
                          ? "录音已暂停"
                          : capturePhase === "error"
                            ? "麦克风不可用"
                            : "打开即录 · 点击开始"}
                </span>
                {recording && nativeBgActive ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700"
                    data-testid="native-bg-keepalive-badge"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    后台保活
                  </span>
                ) : null}
                {recording && asrState === "live" ? (
                  <span
                    className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-700"
                    data-testid="asr-state"
                  >
                    实时转写
                  </span>
                ) : null}
              </div>
              {recording ? (
                <div className="flex h-4 items-end gap-0.5" aria-hidden>
                  {[0.25, 0.5, 0.75, 0.95].map((factor) => (
                    <span
                      key={factor}
                      className="w-1 rounded-full bg-primary/70 transition-all"
                      style={{ height: `${Math.max(3, Math.min(16, level * 850 * factor))}px` }}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            <div className="mt-4 flex flex-col items-center">
              <span
                className="font-mono text-[42px] font-semibold leading-none tracking-tight tabular-nums text-fg"
                data-testid="record-elapsed"
              >
                {formatElapsed(elapsed)}
              </span>

              <canvas
                ref={canvasRef}
                width={340}
                height={56}
                className="mt-3 h-14 w-full rounded-xl border border-white/60 bg-white/45"
              />

              <div className="mt-5 flex flex-col items-center gap-2">
                {capturePhase === "requesting" ? (
                  <button
                    type="button"
                    data-testid="cancel-capture"
                    onClick={cancelPending}
                    aria-label="取消麦克风授权"
                    className="flex h-20 w-20 items-center justify-center rounded-full border border-slate-200/80 bg-white/85 text-fg shadow-md transition active:scale-95"
                  >
                    <X className="h-7 w-7" />
                  </button>
                ) : recording || capturePhase === "stopping" || capturePhase === "interrupted" ? (
                  <button
                    type="button"
                    data-testid="stop-capture"
                    onClick={() => void stopRecording()}
                    disabled={capturePhase === "stopping"}
                    aria-label={capturePhase === "stopping" ? "正在保存录音" : "停止并保存录音"}
                    className="flex h-20 w-20 items-center justify-center rounded-full bg-solid-danger text-white shadow-[0_10px_28px_-6px_rgba(225,29,72,0.55)] ring-4 ring-rose-500/20 transition hover:scale-[1.03] active:scale-95 disabled:cursor-wait disabled:opacity-70"
                  >
                    {capturePhase === "stopping" ? (
                      <Loader2 className="h-7 w-7 animate-spin" />
                    ) : (
                      <Square className="h-7 w-7 fill-current" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="start-capture"
                    onClick={() => void startRecording()}
                    disabled={!hydrated}
                    aria-label={meetingMode ? "开始会议录音" : "开始课堂录音"}
                    className="liquid-glass-primary flex h-20 w-20 items-center justify-center !rounded-full shadow-[0_12px_30px_-8px_rgba(37,99,235,0.55)] ring-4 ring-sky-400/20 transition hover:scale-[1.03] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Mic className="h-8 w-8" />
                  </button>
                )}
                <span className="text-[12.5px] font-medium text-fg-muted">
                  {capturePhase === "requesting"
                    ? "点击取消授权"
                    : capturePhase === "stopping"
                      ? "正在保存并分人识别…"
                      : recording && nativeBgActive
                        ? "后台保活录音中 · 锁屏/拍板书不中断"
                        : recording || capturePhase === "interrupted"
                          ? "点击结束并保存"
                          : meetingMode
                            ? "点击大按钮开始会议录音"
                            : "点击大按钮开始课堂录音"}
                </span>
                {recording ? (
                  <button
                    type="button"
                    data-testid="capture-mark-doubt"
                    onClick={() => void markDoubt()}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-amber-50/90 px-3.5 py-1.5 text-[12px] font-medium text-amber-800 shadow-xs transition hover:bg-amber-100 active:scale-95"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-amber-600" />
                    一键记疑问
                  </button>
                ) : null}
                <span className="sr-only" data-testid="capture-phase">
                  {capturePhase === "requesting" ? "requesting" : formatElapsed(elapsed)}
                </span>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-4 gap-2" data-testid="capture-grid">
              {!meetingMode ? (
                <button
                  type="button"
                  data-testid="capture-photo"
                  onClick={() => void openCamera()}
                  disabled={!hydrated}
                  className="liquid-glass-btn touch-target flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl p-1.5 text-[11.5px] font-medium text-fg disabled:opacity-40"
                >
                  <Camera className="h-4 w-4 text-primary" />
                  拍板书
                </button>
              ) : null}
              {!meetingMode ? (
                <button
                  type="button"
                  data-testid="capture-ppt"
                  onClick={() => {
                    void ensureActiveSession().then((sid) => {
                      if (sid) pptInputRef.current?.click();
                    });
                  }}
                  disabled={!hydrated || pptUploading}
                  className="liquid-glass-btn touch-target flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl p-1.5 text-[11.5px] font-medium text-fg disabled:opacity-40"
                >
                  {pptUploading ? <Loader2 className="h-4 w-4 animate-spin text-sky-600" /> : <FileUp className="h-4 w-4 text-sky-600" />}
                  {pptUploading ? "上传中" : "传课件"}
                </button>
              ) : null}
              <button
                type="button"
                data-testid="audio-import-btn"
                onClick={() => audioImportRef.current?.click()}
                disabled={!hydrated || audioImporting || recording}
                className={cn(
                  "liquid-glass-btn touch-target flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl p-1.5 text-[11.5px] font-medium text-fg disabled:opacity-40",
                  meetingMode && "col-span-2",
                )}
              >
                {audioImporting ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <FileAudio className="h-4 w-4 text-emerald-600" />}
                {audioImporting ? "导入中" : "导音频"}
              </button>
              <button
                type="button"
                data-testid="capture-quick-note"
                onClick={() => {
                  setEventDrawerMode("note");
                  setQuickNoteOpen(true);
                  void ensureActiveSession();
                }}
                disabled={!hydrated}
                className={cn(
                  "liquid-glass-btn touch-target flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl p-1.5 text-[11.5px] font-medium text-fg disabled:opacity-40",
                  meetingMode && "col-span-2",
                )}
              >
                <PenLine className="h-4 w-4 text-violet-600" />
                速记
              </button>
            </div>

            {activeId && !meetingMode ? (
              <div
                className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/50 pt-3 text-[11.5px]"
                data-testid="capture-connected-links"
              >
                <span className="text-fg-subtle">课后联动：</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link
                    href={buildSessionLink(activeId)}
                    className="liquid-glass-action !min-h-[28px] !rounded-full !px-2.5 !py-0.5 !text-[11px]"
                  >
                    <BookOpen className="h-3 w-3 text-primary" />
                    笔记与溯源
                  </Link>
                  <Link
                    href={
                      latestSession?.courseId
                        ? `/flashcards?courseId=${encodeURIComponent(latestSession.courseId)}`
                        : "/flashcards"
                    }
                    className="liquid-glass-action !min-h-[28px] !rounded-full !px-2.5 !py-0.5 !text-[11px]"
                  >
                    <Layers className="h-3 w-3 text-teal-600" />
                    闪卡仓库
                  </Link>
                  <Link
                    href="/homework"
                    className="liquid-glass-action !min-h-[28px] !rounded-full !px-2.5 !py-0.5 !text-[11px]"
                  >
                    <CheckSquare className="h-3 w-3 text-emerald-600" />
                    随堂作业
                  </Link>
                </div>
              </div>
            ) : null}
          </section>

          {activeId ? (
            <DoubtMarkerList sessionId={activeId} refreshKey={doubtRefresh} />
          ) : null}

          {!meetingMode && photo ? (
            <section className="liquid-glass-card min-w-0 rounded-2xl p-4 sm:p-5" data-testid="photo-panel">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-fg">板书照片预览</h2>
                <button
                  type="button"
                  data-testid="capture-photo-panel"
                  onClick={() => void openCamera()}
                  disabled={!hydrated}
                  className="liquid-glass-action !min-h-[34px] !px-3 !text-[12px]"
                >
                  <Camera className="h-3.5 w-3.5" />
                  重拍
                </button>
              </div>
              <div className="mt-3 grid gap-3 rounded-xl border border-white/60 bg-white/55 p-3 sm:grid-cols-[180px_1fr]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt="板书预览" className="h-36 w-full rounded-lg object-cover sm:h-full" />
                <div className="flex flex-col justify-between gap-3">
                  <div>
                    <p className="font-mono text-[11px] text-fg-subtle">
                      拍摄于 {formatClock(photo.capturedAtMs)}
                    </p>
                    {photo.warning ? (
                      <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {photo.warning}
                      </p>
                    ) : (
                      <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {photo.appliedEnhanceLabel ? `已应用「${photo.appliedEnhanceLabel}」` : "画面清晰，可上传识别公式"}
                      </p>
                    )}
                    {photo.sourceCanvas ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-testid="board-enhance-bar">
                        <button
                          type="button"
                          data-testid="open-board-editor"
                          disabled={boardEnhancing}
                          onClick={() => setBoardEditorOpen(true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/8 px-2.5 py-1 text-[11.5px] font-medium text-primary transition hover:bg-primary/15"
                        >
                          <Scan className="h-3.5 w-3.5" />
                          四角透视拉平
                        </button>
                        <button
                          type="button"
                          data-testid="quick-whiteboard-enhance"
                          disabled={boardEnhancing}
                          onClick={() => void applyQuickBoardEnhance("whiteboard")}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-fg transition hover:border-primary/40"
                        >
                          <Sun className="h-3 w-3 text-amber-500" />
                          白板去反光
                        </button>
                        <button
                          type="button"
                          data-testid="quick-blackboard-enhance"
                          disabled={boardEnhancing}
                          onClick={() => void applyQuickBoardEnhance("blackboard")}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-fg transition hover:border-primary/40"
                        >
                          <Sparkles className="h-3 w-3 text-emerald-600" />
                          黑板去反光
                        </button>
                        {photo.appliedEnhanceLabel ? (
                          <button
                            type="button"
                            data-testid="quick-original-restore"
                            disabled={boardEnhancing}
                            onClick={() => void applyQuickBoardEnhance("original")}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-fg-subtle hover:text-fg"
                          >
                            恢复原图
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      data-testid="photo-upload"
                      onClick={() => void uploadPhoto()}
                      disabled={uploadingPhoto || boardEnhancing}
                      className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-medium"
                    >
                      <Upload className="h-4 w-4" />
                      {uploadingPhoto ? "识别上传中…" : "上传并识别"}
                    </button>
                    <button type="button" onClick={() => setPhoto(null)} className="liquid-glass-action">
                      移除
                    </button>
                  </div>
                </div>
              </div>
              <BoardEditorModal
                open={boardEditorOpen}
                sourceCanvas={photo.sourceCanvas ?? null}
                initialCorners={photo.corners}
                initialMode={photo.enhanceMode === "original" ? "auto" : photo.enhanceMode ?? "auto"}
                onClose={() => setBoardEditorOpen(false)}
                onApply={({ canvas, blob, corners, mode, appliedMode }) => {
                  const verdict = assessImage(canvas);
                  const nextUrl = URL.createObjectURL(blob);
                  const label =
                    appliedMode === "whiteboard"
                      ? "透视拉平 + 白板去反光"
                      : appliedMode === "blackboard"
                        ? "透视拉平 + 黑板去反光"
                        : "四角透视拉平";
                  setPhoto((prev) =>
                    prev
                      ? {
                          ...prev,
                          blob,
                          url: nextUrl,
                          corners,
                          enhanceMode: mode,
                          verdict: verdict.blurScore >= 60 ? "pass" : verdict.verdict,
                          warning:
                            verdict.blurScore >= 60
                              ? null
                              : verdict.verdict === "pass"
                                ? null
                                : verdict.message,
                          appliedEnhanceLabel: label,
                        }
                      : null,
                  );
                  setNotice(`已应用「${label}」，点击「上传并识别」即可解析公式。`);
                }}
              />
            </section>
          ) : null}

          {!meetingMode && (jobId || pptFailed || pptUploading) ? (
            <section className="liquid-glass-card min-w-0 rounded-2xl p-4 sm:p-5" data-testid="ppt-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-fg">课件解析进度</h2>
                <button
                  type="button"
                  data-testid="ppt-trigger"
                  onClick={() => pptInputRef.current?.click()}
                  disabled={!hydrated || pptUploading}
                  className="liquid-glass-action !min-h-[34px] !px-3 !text-[12px]"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  {pptUploading ? "上传中…" : "更换课件"}
                </button>
              </div>
              {jobId || pptFailed ? (
                <div className="mt-3 rounded-xl border border-white/60 bg-white/60 p-3" data-testid="job-progress">
                  <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                    <span>解析状态</span>
                    <span className="font-mono" data-testid="job-status">
                      {jobStatus} · <span data-testid="job-percent">{jobPercent}%</span>
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200/70">
                    <div
                      className="h-2 rounded-full bg-primary transition-all"
                      style={{ width: `${Math.max(2, jobPercent)}%` }}
                    />
                  </div>
                  {pptPartial ? (
                    <div className="mt-2 flex items-center justify-between gap-2" data-testid="ppt-partial">
                      <p className="text-[11px] text-amber-700">
                        已完成 {jobFallback?.doneCount ?? "—"} / {jobFallback?.totalCount ?? "—"} 页
                      </p>
                      <button type="button" data-testid="ppt-retry" onClick={retryPpt} className="liquid-glass-action !min-h-[30px] !px-2.5 !text-[11px]">
                        <RefreshCw className="h-3 w-3" />
                        重试未完成页
                      </button>
                    </div>
                  ) : null}
                  {pptFailed ? (
                    <div className="mt-2 space-y-1.5" data-testid="ppt-failed">
                      <p className="text-[11px] text-danger">
                        {jobFallback?.error ?? jobStream.state.message ?? "课件解析未能完成"}
                      </p>
                      <button type="button" data-testid="ppt-retry" onClick={retryPpt} className="liquid-glass-action !min-h-[30px] !px-2.5 !text-[11px]">
                        <RefreshCw className="h-3 w-3" />
                        重新上传
                      </button>
                    </div>
                  ) : null}
                  {jobStatus === "succeeded" && jobFallback ? (
                    <p className="mt-2 text-[11px] text-emerald-700">
                      已完成全部 {jobFallback.doneCount ?? "—"} 页解析并写入课堂笔记。
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="liquid-glass-card p-4 sm:p-5" data-testid="transcript-decompose-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <h2 className="heading-section">语音逐字稿与 AI 笔记</h2>
              </div>
              <div className="flex items-center gap-1.5">
                {transcriptDraft.trim() ? (
                  <button
                    type="button"
                    onClick={copyTranscriptText}
                    className="liquid-glass-action !min-h-[30px] !px-2.5 !text-[11px]"
                  >
                    {copiedTranscript ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedTranscript ? "已复制" : "复制"}</span>
                  </button>
                ) : null}
                {loadingDetail ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-subtle" />
                ) : activeId ? (
                  <>
                    {sessionSegments.length > 0 ? (
                      <button
                        type="button"
                        data-testid="capture-retranscribe-btn"
                        onClick={() => void handleRetranscribeSessionAudio()}
                        disabled={retranscribing || recording}
                        className="liquid-glass-action !min-h-[30px] !px-2.5 !text-[11px] disabled:opacity-45"
                      >
                        {retranscribing ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : <Sparkles className="h-3 w-3 text-primary" />}
                        <span>{retranscribing ? "识别中…" : "分人识别"}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void loadSessionAudioDetail(activeId)}
                      className="liquid-glass-action !min-h-[30px] !px-2.5 !text-[11px]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>刷新</span>
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {recording || interimCaption ? (
              <div className="mt-3 rounded-2xl border border-sky-200/70 bg-sky-50/70 px-3 py-2 text-[12.5px] text-fg">
                <div className="flex items-center justify-between text-[11px] text-sky-700">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                    正在连续录音（停止后自动高精度识别并区分说话人）
                  </span>
                  {asrEngineLabel !== "idle" ? (
                    <span>{asrEngineLabel === "browser" ? "端侧实时" : "云端引擎"}</span>
                  ) : null}
                </div>
                {interimCaption ? (
                  <p className="mt-1 break-words italic text-fg-muted">{interimCaption}…</p>
                ) : null}
              </div>
            ) : null}

            {asrError && asrEngineLabel === "idle" && !recording ? (
              <p className="mt-2.5 rounded-xl bg-amber-50/85 px-3 py-2 text-[11px] text-amber-800">
                {asrError}（已切换至整段音频本地高精度声纹引擎识别，录音完整保留）
              </p>
            ) : null}

            {sessionSegments.length > 0 ? (
              <div className="mt-3 rounded-2xl border border-white/60 bg-white/75 p-3 text-[12px]" data-testid="audio-segments-list">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                      整段课堂录音 · {formatClock(Math.min(...sessionSegments.map((s) => s.startMs)))} -{" "}
                      {formatClock(Math.max(...sessionSegments.map((s) => s.endMs)))}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="capture-segment-delete"
                    aria-label="删除整段课堂录音"
                    onClick={() => {
                      if (sessionSegments.length === 1) {
                        setDeleteSegmentTarget(sessionSegments[0]);
                      } else {
                        setDeleteAllAudioOpen(true);
                      }
                    }}
                    disabled={recording}
                    className="rounded-lg p-1.5 text-fg-subtle hover:bg-rose-50 hover:text-danger disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {(mergedAudioUrl || sessionSegments.find((s) => s.audioUrl)?.audioUrl) ? (
                  <audio
                    ref={audioPlayerRef}
                    controls
                    preload="metadata"
                    src={mediaUrl(mergedAudioUrl || sessionSegments.find((s) => s.audioUrl)?.audioUrl)}
                    className="mt-2 h-9 w-full"
                  />
                ) : null}
                {!transcriptDraft.trim() && sessionSegments.every((s) => isPlaceholderTranscript(s.transcript)) ? (
                  <p className="mt-2 text-[11.5px] text-fg-subtle">
                    {capturePhase === "stopping" || retranscribing
                      ? "正在自动识别声音并区分说话人…"
                      : "整段录音已保存；可点击右上角「分人识别」再次识别，或在下方直接补充课堂文字。"}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="mt-3 space-y-2.5">
              {(() => {
                const hasDiarization = hasSpeakerDiarizationData(sessionSegments);
                const speakerTurnsCount = hasDiarization ? extractSpeakerTurns(sessionSegments).length : 0;
                const showSpeakerView = speakerTurnsCount > 0 && transcriptViewMode === "speakers" && Boolean(activeId);
                return (
                  <>
                    {speakerTurnsCount > 0 ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="inline-flex rounded-full bg-surface-muted/80 p-0.5 text-[11.5px] dark:bg-white/10">
                          <button
                            type="button"
                            data-testid="capture-view-speakers"
                            onClick={() => setTranscriptViewMode("speakers")}
                            className={cn(
                              "rounded-full px-3 py-1 font-medium transition",
                              transcriptViewMode === "speakers" ? "liquid-glass-primary" : "text-fg-muted hover:text-fg",
                            )}
                          >
                            分人对话 ({speakerTurnsCount})
                          </button>
                          <button
                            type="button"
                            data-testid="capture-view-editor"
                            onClick={() => setTranscriptViewMode("editor")}
                            className={cn(
                              "rounded-full px-3 py-1 font-medium transition",
                              transcriptViewMode === "editor" ? "liquid-glass-primary" : "text-fg-muted hover:text-fg",
                            )}
                          >
                            编辑原文
                          </button>
                        </div>
                        {transcriptDirty && transcriptViewMode === "editor" ? (
                          <button
                            type="button"
                            onClick={() => setTranscriptDirty(false)}
                            className="text-[11px] font-medium text-primary hover:underline"
                          >
                            同步最新转写
                          </button>
                        ) : null}
                      </div>
                    ) : transcriptDirty ? (
                      <div className="flex justify-end text-[11px]">
                        <button
                          type="button"
                          onClick={() => setTranscriptDirty(false)}
                          className="font-medium text-primary hover:underline"
                        >
                          同步最新转写
                        </button>
                      </div>
                    ) : null}

                    {showSpeakerView ? (
                      <SpeakerTranscript
                        sessionId={activeId}
                        segments={sessionSegments}
                        onSeek={seekAudioTo}
                        onRenamed={async () => {
                          setTranscriptDirty(false);
                          await loadSessionAudioDetail(activeId);
                        }}
                      />
                    ) : (
                      <textarea
                        id="decompose-transcript-textarea"
                        data-testid="decompose-transcript-input"
                        rows={sessionSegments.length > 0 ? 5 : 7}
                        value={transcriptDraft}
                        onChange={(event) => {
                          setTranscriptDirty(true);
                          setTranscriptDraft(event.target.value);
                        }}
                        placeholder="录音或导入音频后，高精度识别文字会自动出现在这里；也可直接粘贴课堂记录，一键生成 AI 结构化笔记…"
                        className="input-base !rounded-2xl p-3 text-[13px] leading-6"
                      />
                    )}
                  </>
                );
              })()}
              <button
                type="button"
                data-testid="capture-decompose-btn"
                onClick={() => void handleDecomposeTranscript()}
                disabled={!hydrated || decomposing || (!transcriptDraft.trim() && sessionSegments.length === 0)}
                className="liquid-glass-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
              >
                {decomposing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {decomposing ? "AI 正在提炼笔记…" : "AI 整理为结构化笔记"}
              </button>
            </div>

            {decomposeResult ? (
              <div
                className="mt-3 rounded-2xl border border-emerald-200/75 bg-white/80 p-3.5"
                data-testid="decompose-result-box"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    已生成 {decomposeResult.createdCount} 条笔记
                  </span>
                  {activeId ? (
                    <Link
                      href={buildSessionLink(activeId)}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      去课堂详情查看 →
                    </Link>
                  ) : null}
                </div>
                <KatexMarkdown content={decomposeResult.summaryMd} compact />
                {activeId ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-emerald-200/60 pt-2.5">
                    <button
                      type="button"
                      data-testid="capture-to-flashcards-btn"
                      onClick={() => void handleGenerateSessionFlashcards()}
                      disabled={generatingFlashcards}
                      className="liquid-glass-action !min-h-[32px] !px-3 !text-[11.5px]"
                    >
                      {generatingFlashcards ? (
                        <Loader2 className="h-3 w-3 animate-spin text-teal-600" />
                      ) : (
                        <Layers className="h-3 w-3 text-teal-600" />
                      )}
                      <span>
                        {generatedFlashcardsCount !== null
                          ? `已存入 ${generatedFlashcardsCount} 张闪卡`
                          : generatingFlashcards
                            ? "提炼闪卡中…"
                            : "AI 提炼闪卡 → 仓库"}
                      </span>
                    </button>
                    <Link
                      href={
                        latestSession?.courseId
                          ? `/flashcards?courseId=${encodeURIComponent(latestSession.courseId)}`
                          : "/flashcards"
                      }
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal-700 hover:underline"
                    >
                      <span>打开闪卡仓库</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          {showSyncPanel ? (
            <section className="liquid-glass-card rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CloudOff className="h-4 w-4 text-amber-600" />
                  <span className="text-[13px] font-medium text-fg">离线待上传队列</span>
                  <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono text-[11px] text-fg-subtle">
                    <span data-testid="outbox-pending">{queue.pending + queue.failed}</span> 待传
                  </span>
                  {queue.failed > 0 ? (
                    <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[10.5px] text-danger">
                      <span data-testid="outbox-failed">{queue.failed}</span> 失败
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  data-testid="outbox-sync"
                  onClick={() => void handleSync()}
                  disabled={queue.pending + queue.failed === 0 && !queue.syncing}
                  className="liquid-glass-action !min-h-[34px] !px-3 !text-[12px] disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", queue.syncing && "animate-spin")} />
                  <span>{queue.syncing ? "同步中…" : "立即同步"}</span>
                </button>
              </div>
            </section>
          ) : null}
        </aside>
      </div>

      <QuickNoteDrawer
        open={quickNoteOpen}
        sessionId={activeId || "pending"}
        initialMode={eventDrawerMode}
        atMs={captureContextRef.current ? audioElapsedMs() : Math.max(0, elapsed)}
        onClose={() => setQuickNoteOpen(false)}
        onSaved={(message) => {
          setNotice(message);
          setDoubtRefresh((value) => value + 1);
          void refreshQueue();
          if (isOnline()) void syncOutbox();
        }}
      />

      <Dialog
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="新建课堂"
        description="先确定课程与课堂名称，再开始采集"
        placement="bottom"
        testId="create-session-dialog"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="btn-ghost"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void createSession()}
              disabled={creating}
              className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {creating ? "创建中…" : "创建并开始"}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {realCourses.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-[12px] text-fg-subtle">快速选择课表课程</p>
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {realCourses.slice(0, 12).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCourseName(c.name)}
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1 text-[12px] font-medium transition",
                      courseName.trim() === c.name
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <label className="block text-[13px] text-fg-muted">
            课程名称
            <input
              value={courseName}
              onChange={(event) => setCourseName(event.target.value)}
              data-testid="create-course-name"
              data-autofocus
              list="capture-courses-datalist"
              className="mt-1 min-h-[48px] w-full rounded-xl border border-stroke bg-surface px-3 text-[15px] text-fg outline-none focus:border-primary"
              placeholder="输入或点选上方课程名称（选填）"
            />
            <datalist id="capture-courses-datalist">
              {realCourses.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          </label>
          <label className="block text-[13px] text-fg-muted">
            课堂标题
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              data-testid="create-session-title"
              className="mt-1 min-h-[48px] w-full rounded-xl border border-stroke bg-surface px-3 text-[15px] text-fg outline-none focus:border-primary"
              placeholder="输入课堂标题（选填，留空自动命名）"
            />
          </label>
          {error ? (
            <p role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] text-danger">
              {error.view.detail}
            </p>
          ) : null}
        </div>
      </Dialog>

      <DeleteConfirmDialog
        open={deleteSegmentTarget !== null || deleteAllAudioOpen}
        onClose={() => {
          setDeleteSegmentTarget(null);
          setDeleteAllAudioOpen(false);
        }}
        onConfirm={confirmDeleteAudioSegment}
        importance="medium"
        title={deleteAllAudioOpen ? "删除本节整段课堂录音？" : "删除这段课堂录音？"}
        description={
          deleteAllAudioOpen
            ? `将删除当前课堂的全部 ${sessionSegments.length} 条音频记录及对应逐字稿。`
            : deleteSegmentTarget
              ? `时间段 ${formatClock(deleteSegmentTarget.startMs)} - ${formatClock(deleteSegmentTarget.endMs)}，包含原始录音音频及对应逐字稿文字。`
              : undefined
        }
      />

      <DeleteConfirmDialog
        open={deleteSessionOpen}
        onClose={() => setDeleteSessionOpen(false)}
        onConfirm={confirmDeleteActiveSession}
        importance={sessionSegments.length > 0 || (latestSession?.noteBlockCount ?? 0) > 0 ? "high" : "medium"}
        title={latestSession ? `删除课堂「${latestSession.title}」？` : "删除当前课堂？"}
        description={
          latestSession
            ? `当前课堂共包含 ${sessionSegments.length} 段录音、${latestSession.noteBlockCount} 条笔记与关联检索索引。`
            : undefined
        }
      />
    </AppShell>
  );
}
