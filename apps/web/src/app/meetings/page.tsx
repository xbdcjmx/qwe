"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronRight,
  Copy,
  Edit3,
  FileAudio,
  FileSpreadsheet,
  FolderKanban,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Share2,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ApiSessionSummary, MeetingMinutesOut } from "@scholarpulse/shared";
import { AddToTopicModal } from "@/components/add-to-topic-modal";
import { AppShell } from "@/components/app-shell";
import { ExportButtons } from "@/components/export-buttons";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { MeetingCollabPanel } from "@/components/meeting-collab-panel";
import { SpeakerTranscript, extractSpeakerTurns, hasSpeakerDiarizationData } from "@/components/speaker-transcript";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { ConfirmDialog } from "@/components/ui/dialog";
import { errorMessage, mediaUrl, typedCall, typedCallRaw } from "@/lib/api";
import { computeRms, decodeAudioToWavChunks, encodeWav } from "@/lib/audio";
import { requestMicrophoneStream } from "@/lib/device";
import { enqueueCapture } from "@/lib/offline-queue";
import { useGlobalRecorder } from "@/providers/global-recorder-provider";
import {
  getBackgroundRecorderPlugin,
  hasNativeBackgroundRecorder,
  readNativeFileAsFile,
  type BackgroundRecorderPluginInterface,
  type NativeRecorderSegment,
} from "@/lib/native-capabilities";
import { cn, formatDateTime, formatElapsed } from "@/lib/utils";

const MEETING_CHUNK_SECONDS = 120;

interface BrowserSpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0?: { transcript?: string };
  }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

/** 处理default小组会议title。 */
function defaultMeetingTitle(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `会议 · ${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** UI 组件：渲染会议列表content界面与交互。 */
function MeetingsContent() {
  const router = useRouter();
  const globalRecorder = useGlobalRecorder();
  const sp = useSearchParams();
  const queryId = sp.get("id") ?? sp.get("sessionId") ?? "";

  const [meetings, setMeetings] = useState<ApiSessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState(queryId);
  const [meetingDetail, setMeetingDetail] = useState<MeetingMinutesOut | null>(null);
  const [mergedAudioUrl, setMergedAudioUrl] = useState<string | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [transcriptDirty, setTranscriptDirty] = useState(false);
  const [minutesDraft, setMinutesDraft] = useState("");
  const [activeTab, setActiveTab] = useState<"minutes" | "transcript" | "collab">("minutes");
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [transcriptViewMode, setTranscriptViewMode] = useState<"speakers" | "editor">("speakers");
  const [retranscribing, setRetranscribing] = useState(false);
  const [editingMinutes, setEditingMinutes] = useState(false);
  const [copiedMinutes, setCopiedMinutes] = useState(false);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [working, setWorking] = useState<"generate" | "save" | "import" | "refresh" | null>(null);
  const [recording, setRecording] = useState(false);
  const [nativeBgActive, setNativeBgActive] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimLine, setInterimLine] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [discardMinutesConfirmOpen, setDiscardMinutesConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "meeting"; meeting: ApiSessionSummary }
    | { kind: "clip"; clipId: string; startMs: number; endMs: number }
    | null
  >(null);

  const audioImportRef = useRef<HTMLInputElement | null>(null);
  const activeIdRef = useRef(selectedId);
  const recordingRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const chunkBufferRef = useRef<Float32Array[]>([]);
  const chunkSamplesRef = useRef(0);
  const sentSamplesRef = useRef(0);
  const baseOffsetMsRef = useRef(0);
  const sampleRateRef = useRef(16000);
  const pendingSpeechRef = useRef<string[]>([]);
  const inFlightUploadsRef = useRef<Set<Promise<void>>>(new Set());
  const nativeBgActiveRef = useRef(false);
  const nativeElapsedMsRef = useRef(0);
  const syncedNativeSegmentsRef = useRef<Set<string>>(new Set());
  const nativeStopResolverRef = useRef<((segments: NativeRecorderSegment[]) => void) | null>(null);

  useEffect(() => {
    activeIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (queryId && queryId !== selectedId) {
      setSelectedId(queryId);
    }
  }, [queryId, selectedId]);

  const loadMeetingDetail = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setMeetingDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const detail = await typedCall<MeetingMinutesOut>(
        `/meetings/${encodeURIComponent(sessionId)}/minutes`,
      );
      if (activeIdRef.current !== sessionId) return;
      setMeetingDetail(detail);
      const segs = detail.audioSegments ?? [];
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
      setMinutesDraft(detail.minutesMd || "");
      setTranscriptDraft((prev) => (transcriptDirty && prev ? prev : detail.transcript || ""));
      if (!detail.minutesMd && detail.transcript) {
        setActiveTab("transcript");
      }
    } catch (caught) {
      if (activeIdRef.current === sessionId) {
        setError(errorMessage(caught).message);
      }
    } finally {
      if (activeIdRef.current === sessionId) {
        setLoadingDetail(false);
      }
    }
  }, [transcriptDirty]);

  useEffect(() => {
    const controller = new AbortController();
    typedCall<ApiSessionSummary[]>("/sessions?sessionMode=meeting", { signal: controller.signal })
      .then((list) => {
        setMeetings(list);
        if (!activeIdRef.current && list.length > 0) {
          setSelectedId(list[0].id);
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(errorMessage(caught).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingList(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setMeetingDetail(null);
      setMinutesDraft("");
      if (!transcriptDirty) setTranscriptDraft("");
      return;
    }
    void loadMeetingDetail(selectedId);
  }, [selectedId, loadMeetingDetail, transcriptDirty]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      if (nativeBgActiveRef.current) return;
      const rate = sampleRateRef.current || 16000;
      setElapsedMs(
        baseOffsetMsRef.current +
          Math.round(((sentSamplesRef.current + chunkSamplesRef.current) / rate) * 1000),
      );
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  const uploadNativeMeetingSegments = useCallback(
    async (
      nativeSegments: NativeRecorderSegment[],
      plugin: BackgroundRecorderPluginInterface | null,
      fallbackSessionId: string,
    ) => {
      if (!Array.isArray(nativeSegments) || nativeSegments.length === 0) return 0;
      let uploadedCount = 0;
      for (const seg of nativeSegments) {
        const sid = seg.sessionId || fallbackSessionId || activeIdRef.current;
        if (!sid) continue;
        const dedupeKey = seg.filePath || `${sid}:${seg.fileName}:${seg.startMs}:${seg.endMs}`;
        if (syncedNativeSegmentsRef.current.has(dedupeKey)) continue;
        syncedNativeSegmentsRef.current.add(dedupeKey);
        try {
          const audioFile = await readNativeFileAsFile({
            filePath: seg.filePath,
            fileName: seg.fileName || "meeting-native-segment.wav",
            mimeType: seg.mimeType || "audio/wav",
            blob: seg.blob,
          });
          const form = new FormData();
          form.append("audio", audioFile, seg.fileName || "meeting-native-segment.wav");
          form.append("start_ms", String(Math.max(0, Math.round(seg.startMs ?? 0))));
          form.append("end_ms", String(Math.max(0, Math.round(seg.endMs ?? seg.durationMs ?? 0))));
          const res = await typedCallRaw<{ segment?: { transcript?: string } }>(
            `/sessions/${encodeURIComponent(sid)}/audio-chunk`,
            { method: "POST", body: form },
          );
          const recognized = res.data?.segment?.transcript?.trim() ?? "";
          if (recognized && !recognized.startsWith("[录音已")) {
            setTranscriptDraft((prev) => (prev ? `${prev}\n${recognized}` : recognized));
          }
          uploadedCount += 1;
          if (plugin && seg.filePath) {
            void plugin.deleteSegmentFile({ filePath: seg.filePath }).catch(() => null);
          }
        } catch (caught) {
          syncedNativeSegmentsRef.current.delete(dedupeKey);
          setError(errorMessage(caught).message);
        }
      }
      return uploadedCount;
    },
    [],
  );

  // Android 原生前台保活录音事件桥接（切后台/锁屏不中断 + 通知栏停止同步回写）
  useEffect(() => {
    const plugin = getBackgroundRecorderPlugin();
    if (!plugin) return;

    let disposed = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const bind = async (promise: Promise<{ remove: () => Promise<void> }>) => {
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
        if (disposed || !nativeBgActiveRef.current) return;
        nativeElapsedMsRef.current = Math.max(0, data.elapsedMs ?? 0);
        setElapsedMs(nativeElapsedMsRef.current);
        setAudioLevel(Math.max(0, data.amplitude ?? 0));
      }),
    );

    void bind(
      plugin.addListener("segmentReady", (seg) => {
        if (disposed || !nativeBgActiveRef.current) return;
        const sid = seg.sessionId || activeIdRef.current;
        if (!sid) return;
        const task = uploadNativeMeetingSegments([seg], plugin, sid).then(() => undefined);
        inFlightUploadsRef.current.add(task);
        void task.finally(() => inFlightUploadsRef.current.delete(task));
      }),
    );

    void bind(
      plugin.addListener("recordingStopped", (payload) => {
        if (disposed) return;
        const resolver = nativeStopResolverRef.current;
        if (resolver) {
          nativeStopResolverRef.current = null;
          resolver(payload.segments ?? []);
          return;
        }
        if (!nativeBgActiveRef.current) return;
        const sid = payload.sessionId || activeIdRef.current;
        nativeBgActiveRef.current = false;
        setNativeBgActive(false);
        recordingRef.current = false;
        setRecording(false);
        setAudioLevel(0);
        setNotice("已从通知栏停止会议录音，正在汇总分段并转写…");
        void (async () => {
          try {
            await uploadNativeMeetingSegments(payload.segments ?? [], plugin, sid);
            const drained = await plugin.drainPending().catch(() => null);
            if (drained?.segments?.length) {
              await uploadNativeMeetingSegments(drained.segments, plugin, sid);
            }
            if (!disposed && sid) {
              setTranscriptDirty(false);
              await loadMeetingDetail(sid);
              setNotice("后台保活录音已结束并转写完成，点击「一键生成会议纪要」即可出稿。");
            }
          } catch (caught) {
            if (!disposed) setError(errorMessage(caught).message);
          }
        })();
      }),
    );

    void bind(
      plugin.addListener("recordingError", (payload) => {
        if (disposed || !nativeBgActiveRef.current) return;
        nativeBgActiveRef.current = false;
        setNativeBgActive(false);
        recordingRef.current = false;
        setRecording(false);
        setError(payload.message || "Android 后台保活录音服务异常中断");
      }),
    );

    // 挂载检查是否有进行中的小组会议后台录音
    void (async () => {
      try {
        const status = await plugin.getStatus();
        if (disposed || !status) return;
        if (status.active && status.sessionId && status.courseName === "小组会议") {
          activeIdRef.current = status.sessionId;
          setSelectedId(status.sessionId);
          nativeBgActiveRef.current = true;
          setNativeBgActive(true);
          recordingRef.current = true;
          setRecording(true);
          nativeElapsedMsRef.current = status.elapsedMs || 0;
          setElapsedMs(nativeElapsedMsRef.current);
          setActiveTab("transcript");
          setNotice("已恢复正在进行的 Android 后台保活会议录音。");
          const drained = await plugin.drainPending().catch(() => null);
          if (drained?.segments?.length) {
            await uploadNativeMeetingSegments(drained.segments, plugin, status.sessionId);
          }
        }
      } catch {
        /* ignore */
      }
    })();

    const onVisibility = () => {
      if (document.visibilityState !== "visible" || !nativeBgActiveRef.current) return;
      void (async () => {
        try {
          const status = await plugin.getStatus();
          const sid = status?.sessionId || activeIdRef.current;
          const drained = await plugin.drainPending().catch(() => null);
          if (drained?.segments?.length && sid) {
            await uploadNativeMeetingSegments(drained.segments, plugin, sid);
          }
          if (status?.active) {
            nativeElapsedMsRef.current = status.elapsedMs ?? nativeElapsedMsRef.current;
            setElapsedMs(nativeElapsedMsRef.current);
          } else if (nativeBgActiveRef.current) {
            nativeBgActiveRef.current = false;
            setNativeBgActive(false);
            recordingRef.current = false;
            setRecording(false);
            if (sid) await loadMeetingDetail(sid);
          }
        } catch {
          /* ignore */
        }
      })();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      for (const h of handles) {
        void h.remove().catch(() => null);
      }
    };
  }, [loadMeetingDetail, uploadNativeMeetingSegments]);

  const stopAudioEngine = useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    setAudioLevel(0);
    setInterimLine("");
    try {
      speechRecRef.current?.stop();
    } catch {
      /* ignore */
    }
    speechRecRef.current = null;
    processorRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    void ctx?.close().catch(() => null);
  }, []);

  const handoffOnUnmountRef = useRef<() => void>(() => {});
  handoffOnUnmountRef.current = () => {
    if (nativeBgActiveRef.current) return;
    const sid = activeIdRef.current;
    if (
      recordingRef.current &&
      sid &&
      streamRef.current &&
      streamRef.current.getTracks().some((t) => t.readyState === "live")
    ) {
      const liveStream = streamRef.current;
      streamRef.current = null;
      const curTitle = meetings.find((m) => m.id === sid)?.title || meetingDetail?.title || "小组会议";
      const curElapsed = elapsedMs;
      const curOffset =
        baseOffsetMsRef.current +
        Math.round((sentSamplesRef.current / (sampleRateRef.current || 16000)) * 1000);
      void flushAudioChunk(sid);
      stopAudioEngine();
      void globalRecorder.adoptWebRecording({
        sessionId: sid,
        sessionTitle: curTitle,
        courseName: "会议纪要",
        mode: "meeting",
        returnHref: `/meetings?id=${encodeURIComponent(sid)}`,
        stream: liveStream,
        elapsedMs: curElapsed,
        offsetMs: curOffset,
      });
      return;
    }
    stopAudioEngine();
  };

  useEffect(() => {
    return () => handoffOnUnmountRef.current();
  }, []);

  const ensureMeetingSession = async (seedText?: string): Promise<string> => {
    if (activeIdRef.current) return activeIdRef.current;
    const firstLine = (seedText || "")
      .split(/\r?\n/)[0]
      ?.replace(/^\[[^\]]+\]\s*/, "")
      .trim()
      .slice(0, 20);
    const title = firstLine ? `会议 · ${firstLine}` : defaultMeetingTitle();
    const created = await typedCall<ApiSessionSummary>("/sessions", {
      method: "POST",
      body: JSON.stringify({ title, sessionMode: "meeting" }),
    });
    setMeetings((prev) => [created, ...prev]);
    activeIdRef.current = created.id;
    setSelectedId(created.id);
    router.replace(`/meetings?id=${encodeURIComponent(created.id)}`);
    return created.id;
  };

  const createFreshMeeting = async () => {
    if (recording) await stopRecording();
    setError("");
    setNotice("");
    setTranscriptDirty(false);
    setTranscriptDraft("");
    setMinutesDraft("");
    setEditingMinutes(false);
    setActiveTab("minutes");
    try {
      const created = await typedCall<ApiSessionSummary>("/sessions", {
        method: "POST",
        body: JSON.stringify({ title: defaultMeetingTitle(), sessionMode: "meeting" }),
      });
      setMeetings((prev) => [created, ...prev]);
      activeIdRef.current = created.id;
      setSelectedId(created.id);
      router.replace(`/meetings?id=${encodeURIComponent(created.id)}`);
      setNotice("已新建会议，可直接点击「开始会议录音」或粘贴原文。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  };

  const flushAudioChunk = async (sessionId: string) => {
    const buffers = chunkBufferRef.current;
    if (buffers.length === 0) return;
    const rate = sampleRateRef.current || 16000;
    const samples = chunkSamplesRef.current;
    const startMs = baseOffsetMsRef.current + Math.round((sentSamplesRef.current / rate) * 1000);
    const endMs =
      baseOffsetMsRef.current + Math.round(((sentSamplesRef.current + samples) / rate) * 1000);
    sentSamplesRef.current += samples;
    chunkSamplesRef.current = 0;
    chunkBufferRef.current = [];
    const speechText = pendingSpeechRef.current.splice(0).join(" ").trim();
    const blob = encodeWav(buffers, rate, 16000);

    const form = new FormData();
    form.append("audio", blob, "meeting-chunk.wav");
    form.append("start_ms", String(startMs));
    form.append("end_ms", String(endMs));
    if (speechText) form.append("transcript", speechText);
    try {
      const res = await typedCallRaw<{ segment: { transcript: string } }>(
        `/sessions/${encodeURIComponent(sessionId)}/audio-chunk`,
        { method: "POST", body: form },
      );
      const recognized = res.data?.segment?.transcript?.trim() ?? "";
      if (recognized && !recognized.startsWith("[录音已")) {
        setTranscriptDraft((prev) => (prev ? `${prev}\n${recognized}` : recognized));
      }
    } catch {
      // 网络波动或离线时写入本地离线队列，避免静默丢失会议录音分片
      await enqueueCapture({
        sessionId,
        kind: "audio",
        endpoint: `/sessions/${sessionId}/audio-chunk`,
        blob,
        filename: `meeting-${startMs}-${endMs}.wav`,
        payload: {
          startMs,
          endMs,
          ...(speechText ? { transcript: speechText } : {}),
        },
      }).catch(() => null);
    }
  };

  const startRecording = async () => {
    if (recording || working) return;
    setError("");
    setNotice("");

    // Android 原生前台保活录音分支（切后台、锁屏不中断 + 通知栏常驻计时）
    const nativePlugin = getBackgroundRecorderPlugin();
    if (nativePlugin) {
      try {
        setNotice(hasNativeBackgroundRecorder() ? "正在启动 Android 后台保活录音服务…" : "正在启动原生录音…");
        const sid = await ensureMeetingSession(transcriptDraft);
        const existingEnd = (meetingDetail?.audioSegments ?? []).reduce(
          (max, clip) => Math.max(max, clip.endMs || 0),
          0,
        );
        const currentTitle =
          meetings.find((m) => m.id === sid)?.title ||
          meetingDetail?.title ||
          defaultMeetingTitle();
        const started = await nativePlugin.start({
          sessionId: sid,
          courseName: "小组会议",
          sessionTitle: currentTitle,
          offsetMs: existingEnd,
        });
        nativeBgActiveRef.current = true;
        setNativeBgActive(true);
        nativeElapsedMsRef.current = existingEnd;
        setElapsedMs(existingEnd);
        recordingRef.current = true;
        setRecording(true);
        setActiveTab("transcript");
        globalRecorder.syncExternalRecorder({
          status: "recording",
          sessionId: sid,
          sessionTitle: currentTitle,
          courseName: "会议纪要",
          mode: "meeting",
          returnHref: `/meetings?id=${encodeURIComponent(sid)}`,
          elapsedMs: existingEnd,
        });
        setNotice(
          started?.notificationsGranted === false
            ? "已开启 Android 后台保活录音（切后台/锁屏不中断）；授予通知权限后可在通知栏查看计时。"
            : "已开启 Android 后台保活录音：切后台或熄屏均不中断，随时点击「结束录音」自动汇总。",
        );
        return;
      } catch (caught) {
        nativeBgActiveRef.current = false;
        setNativeBgActive(false);
        recordingRef.current = false;
        setRecording(false);
        setError(caught instanceof Error ? caught.message : errorMessage(caught).message);
        return;
      }
    }

    let stream: MediaStream | null = null;
    try {
      stream = await requestMicrophoneStream();
      const sid = await ensureMeetingSession(transcriptDraft);
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") await ctx.resume();
      audioCtxRef.current = ctx;
      sampleRateRef.current = ctx.sampleRate || 16000;
      const existingEnd = (meetingDetail?.audioSegments ?? []).reduce(
        (max, clip) => Math.max(max, clip.endMs || 0),
        0,
      );
      baseOffsetMsRef.current = existingEnd;
      sentSamplesRef.current = 0;
      chunkSamplesRef.current = 0;
      chunkBufferRef.current = [];
      pendingSpeechRef.current = [];

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      sourceRef.current = source;
      processorRef.current = processor;
      source.connect(processor);
      if (typeof ctx.createGain === "function") {
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
      } else {
        processor.connect(ctx.destination);
      }

      recordingRef.current = true;
      setRecording(true);
      setActiveTab("transcript");
      setNotice("正在录音并实时识别中，随时点击「结束录音」自动汇总…");

      const SpeechConstructor =
        (window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: SpeechCtor }).webkitSpeechRecognition;
      if (SpeechConstructor) {
        try {
          const rec = new SpeechConstructor();
          rec.lang = "zh-CN";
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (event) => {
            let live = "";
            for (let idx = event.resultIndex; idx < event.results.length; idx += 1) {
              const item = event.results[idx];
              const text = item[0]?.transcript?.trim() ?? "";
              if (!text) continue;
              if (item.isFinal) {
                pendingSpeechRef.current.push(text);
                setInterimLine("");
              } else {
                live = text;
              }
            }
            if (live) setInterimLine(live);
          };
          rec.onerror = () => {
            /* graceful fallback to backend WAV transcription */
          };
          rec.start();
          speechRecRef.current = rec;
        } catch {
          /* ignore */
        }
      }

      processor.onaudioprocess = (event) => {
        if (!recordingRef.current) return;
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        chunkBufferRef.current.push(copy);
        chunkSamplesRef.current += copy.length;
        setAudioLevel(computeRms(copy));

        if (chunkSamplesRef.current >= (sampleRateRef.current || 16000) * MEETING_CHUNK_SECONDS) {
          const task = flushAudioChunk(sid).catch(() => undefined);
          inFlightUploadsRef.current.add(task);
          void task.finally(() => inFlightUploadsRef.current.delete(task));
        }
      };
    } catch (caught) {
      stream?.getTracks().forEach((track) => track.stop());
      stopAudioEngine();
      setError(caught instanceof Error ? caught.message : errorMessage(caught).message);
    }
  };

  const stopRecording = async () => {
    if (!recordingRef.current) return;
    const sid = activeIdRef.current;

    if (nativeBgActiveRef.current) {
      const nativePlugin = getBackgroundRecorderPlugin();
      nativeBgActiveRef.current = false;
      setNativeBgActive(false);
      recordingRef.current = false;
      setRecording(false);
      setAudioLevel(0);
      globalRecorder.clearExternalRecorder();
      setNotice("正在停止后台保活录音并完成分段转写…");
      try {
        if (nativePlugin) {
          const stoppedSegments = await new Promise<NativeRecorderSegment[]>((resolve) => {
            const timeout = window.setTimeout(() => {
              if (nativeStopResolverRef.current) {
                nativeStopResolverRef.current = null;
                resolve([]);
              }
            }, 1500);
            nativeStopResolverRef.current = (segs) => {
              window.clearTimeout(timeout);
              resolve(segs);
            };
            void nativePlugin.stop().catch(() => {
              window.clearTimeout(timeout);
              nativeStopResolverRef.current = null;
              resolve([]);
            });
          });
          await Promise.allSettled([...inFlightUploadsRef.current]);
          if (sid) {
            if (stoppedSegments.length > 0) {
              await uploadNativeMeetingSegments(stoppedSegments, nativePlugin, sid);
            }
            const drained = await nativePlugin.drainPending().catch(() => null);
            if (drained?.segments?.length) {
              await uploadNativeMeetingSegments(drained.segments, nativePlugin, sid);
            }
          }
        }
        if (sid) {
          setTranscriptDirty(false);
          await loadMeetingDetail(sid);
        }
        setNotice("后台保活录音已结束并转写完成，点击「一键生成会议纪要」即可出稿。");
      } catch (caught) {
        setError(errorMessage(caught).message);
      }
      return;
    }

    stopAudioEngine();
    if (!sid) return;
    setNotice("正在保存最后一段录音并完成识别…");
    try {
      await Promise.allSettled([...inFlightUploadsRef.current]);
      await flushAudioChunk(sid);
      setTranscriptDirty(false);
      await loadMeetingDetail(sid);
      setNotice("录音已结束并转写完成，点击「一键生成会议纪要」即可出稿。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  };

  const stopBeforeBackRef = useRef<() => Promise<void>>(async () => {});
  stopBeforeBackRef.current = stopRecording;

  useEffect(() => {
    const onBeforeBack = (event: Event) => {
      if (!recordingRef.current) return;
      event.preventDefault();
      void stopBeforeBackRef.current();
      setNotice("已安全停止并保存当前会议录音；再次点击返回即可离开。");
    };
    window.addEventListener("scholarpulse:before-back", onBeforeBack);
    return () => window.removeEventListener("scholarpulse:before-back", onBeforeBack);
  }, []);

  const handleImportAudio = async (file: File) => {
    if (working || recording) return;
    setWorking("import");
    setError("");
    setNotice(`正在解码 ${file.name} 并分段转写…`);
    try {
      const sid = await ensureMeetingSession(file.name.replace(/\.[^.]+$/, ""));
      const existingEnd = (meetingDetail?.audioSegments ?? []).reduce(
        (max, clip) => Math.max(max, clip.endMs || 0),
        0,
      );
      const chunks = await decodeAudioToWavChunks(file, 20);
      let count = 0;
      for (const chunk of chunks) {
        const form = new FormData();
        form.append("audio", chunk.blob, `meeting-import-${count}.wav`);
        form.append("start_ms", String(existingEnd + chunk.startMs));
        form.append("end_ms", String(existingEnd + chunk.endMs));
        await typedCallRaw(`/sessions/${encodeURIComponent(sid)}/audio-chunk`, {
          method: "POST",
          body: form,
        });
        count += 1;
        setNotice(`音频转写进度：${count} / ${chunks.length} 段…`);
      }
      setTranscriptDirty(false);
      await loadMeetingDetail(sid);
      setActiveTab("transcript");
      setNotice(`已导入 ${count} 段音频并提取文字，可点击「一键生成会议纪要」。`);
    } catch (caught) {
      setError(errorMessage(caught).message);
      setNotice("");
    } finally {
      setWorking(null);
    }
  };

  const handleGenerateAndSave = async () => {
    if (working || recording) return;
    if (!transcriptDraft.trim() && !(meetingDetail?.audioSegments?.length)) {
      setActiveTab("transcript");
      setError("请先开始录音、导入音频，或在此输入/粘贴会议发言文字。");
      return;
    }
    setWorking("generate");
    setError("");
    setNotice("正在用统一 AI 接口提炼结构化会议纪要…");
    try {
      const sid = await ensureMeetingSession(transcriptDraft);
      const draft = await typedCall<{ minutesMd: string }>(
        `/meetings/${encodeURIComponent(sid)}/minutes/generate`,
        {
          method: "POST",
          body: JSON.stringify({ transcript: transcriptDraft }),
        },
      );
      const saved = await typedCall<MeetingMinutesOut>(
        `/meetings/${encodeURIComponent(sid)}/minutes`,
        {
          method: "PUT",
          body: JSON.stringify({
            minutesMd: draft.minutesMd,
            transcript: transcriptDraft,
          }),
        },
      );
      setMeetingDetail(saved);
      setMinutesDraft(saved.minutesMd || draft.minutesMd);
      setTranscriptDirty(false);
      setEditingMinutes(false);
      setActiveTab("minutes");
      setNotice("AI 会议纪要已生成并自动保存。");
    } catch (caught) {
      setError(errorMessage(caught).message);
      setNotice("");
    } finally {
      setWorking(null);
    }
  };

  const handleSaveManual = async () => {
    if (working) return;
    setWorking("save");
    setError("");
    setNotice("");
    try {
      const sid = await ensureMeetingSession(transcriptDraft);
      const saved = await typedCall<MeetingMinutesOut>(
        `/meetings/${encodeURIComponent(sid)}/minutes`,
        {
          method: "PUT",
          body: JSON.stringify({
            minutesMd: minutesDraft,
            transcript: transcriptDraft,
          }),
        },
      );
      setMeetingDetail(saved);
      setMinutesDraft(saved.minutesMd || "");
      setTranscriptDirty(false);
      setEditingMinutes(false);
      setNotice("内容已保存。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setWorking(null);
    }
  };

  const confirmDeleteMeetingOrClip = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === "meeting") {
      const sessionId = deleteTarget.meeting.id;
      await typedCall(`/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
      const next = meetings.filter((m) => m.id !== sessionId);
      setMeetings(next);
      if (selectedId === sessionId) {
        const fallbackId = next[0]?.id ?? "";
        setSelectedId(fallbackId);
        router.replace(fallbackId ? `/meetings?id=${encodeURIComponent(fallbackId)}` : "/meetings");
      }
      setNotice("已删除该会议记录。");
      return;
    }
    if (deleteTarget.kind === "clip" && selectedId) {
      await typedCall(`/sessions/${encodeURIComponent(selectedId)}/audio-segments`, {
        method: "DELETE",
      });
      setMergedAudioUrl(null);
      setTranscriptDirty(false);
      await loadMeetingDetail(selectedId);
      setNotice("已删除本节整段会议录音。");
    }
  };

  const copyMinutes = () => {
    if (!minutesDraft.trim()) return;
    void navigator.clipboard?.writeText(minutesDraft).then(() => {
      setCopiedMinutes(true);
      window.setTimeout(() => setCopiedMinutes(false), 1800);
    });
  };

  const handleRetranscribeMeeting = async () => {
    if (!selectedId || retranscribing || recording) return;
    setRetranscribing(true);
    setError("");
    try {
      const res = await typedCall<{ updated?: number; speakerCount?: number }>(
        `/sessions/${encodeURIComponent(selectedId)}/audio/retranscribe?force=true`,
        { method: "POST" },
      );
      setTranscriptDirty(false);
      await loadMeetingDetail(selectedId);
      setActiveTab("transcript");
      setTranscriptViewMode("speakers");
      const spk = res.speakerCount && res.speakerCount >= 2 ? `，已区分 ${res.speakerCount} 位发言人` : "";
      setNotice(
        res.updated && res.updated > 0
          ? `已完成高精度识别${spk}，点击发言人名称可修改姓名。`
          : "已检查会议录音；若声音过小，可手动编辑原文后生成纪要。",
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setRetranscribing(false);
    }
  };

  const activeMeeting = meetings.find((m) => m.id === selectedId);
  const segments = meetingDetail?.audioSegments ?? [];
  const speakerTurnsCount = hasSpeakerDiarizationData(segments)
    ? extractSpeakerTurns(segments).length
    : 0;

  const seekAudioTo = (startMs: number) => {
    const el = audioPlayerRef.current;
    if (!el) return;
    const baseMs = segments.length > 0 ? Math.min(...segments.map((s) => s.startMs || 0)) : 0;
    const targetSec = Math.max(0, (startMs - baseMs) / 1000);
    try {
      el.currentTime = targetSec;
      void el.play().catch(() => {});
    } catch {
      /* ignore */
    }
  };

  return (
    <AppShell active="meetings" title="会议纪要" mobileBack={{ href: "/", label: "首页" }}>
      <input
        ref={audioImportRef}
        type="file"
        data-testid="meeting-import-input"
        accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.webm,.flac"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleImportAudio(file);
        }}
      />

      <div className="page-focus space-y-4 pb-6">
        {/* 豆包风格：打开即用的录音与一键出稿主工作区 */}
        <section className="liquid-glass-card p-4 sm:p-5" data-testid="meeting-studio">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={cn(
                  "h-2.5 w-2.5 shrink-0 rounded-full",
                  recording ? "animate-pulse bg-rose-500" : "bg-emerald-500",
                )}
              />
              <h2 className="truncate text-[15px] font-semibold text-fg" data-testid="meeting-active-title">
                {activeMeeting?.title ?? meetingDetail?.title ?? "即时会议 · 打开即用"}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {recording ? (
                <span className="rounded-full bg-rose-50 px-2.5 py-1 font-mono text-[12px] font-semibold tabular-nums text-rose-600">
                  {formatElapsed(elapsedMs)}
                </span>
              ) : null}
              {nativeBgActive ? (
                <span
                  data-testid="meeting-native-bg-badge"
                  className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                >
                  后台保活
                </span>
              ) : null}
              <button
                type="button"
                data-testid="meeting-new-btn"
                onClick={() => void createFreshMeeting()}
                disabled={recording || working !== null}
                className="liquid-glass-action !min-h-[34px] shrink-0 !px-3 !text-[12px] disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" />
                新建
              </button>
            </div>
          </div>
          <p className="mt-1 text-[11.5px] text-fg-subtle">
            {recording
              ? `连续录音中 · ${formatElapsed(elapsedMs)} · 停止后自动分人转写`
              : segments.length > 0
                ? "已保存整段会议录音 · 支持区分发言人与一键出稿"
                : "点击「开始会议录音」自动分人转写并提炼待办"}
          </p>

          <div className="mt-3.5 flex items-center gap-2.5">
            {recording ? (
              <button
                type="button"
                data-testid="meeting-record-toggle"
                onClick={() => void stopRecording()}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl bg-solid-danger px-4 text-[13.5px] font-medium text-white shadow-sm transition hover:bg-solid-danger/90"
              >
                <Square className="h-4 w-4 fill-current" />
                结束录音 ({formatElapsed(elapsedMs)})
                <span
                  className="ml-0.5 inline-block h-2 w-2 rounded-full bg-white/80 transition-transform"
                  style={{ transform: `scale(${Math.min(1.9, 1 + audioLevel * 15)})` }}
                />
              </button>
            ) : (
              <button
                type="button"
                data-testid="meeting-record-toggle"
                onClick={() => void startRecording()}
                disabled={working !== null}
                className="liquid-glass-primary inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-medium disabled:opacity-50"
              >
                <Mic className="h-4 w-4" />
                开始会议录音
              </button>
            )}
            <button
              type="button"
              data-testid="meeting-import-audio"
              onClick={() => audioImportRef.current?.click()}
              disabled={recording || working !== null}
              className="liquid-glass-action !min-h-[46px] shrink-0 !rounded-2xl !px-3.5 !text-[13px] disabled:opacity-45"
            >
              {working === "import" ? (
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
              ) : (
                <FileAudio className="h-4 w-4 text-primary" />
              )}
              <span>{working === "import" ? "导入中…" : "导入音频"}</span>
            </button>
          </div>

          {globalRecorder.status !== "idle" &&
          !globalRecorder.isExternal &&
          globalRecorder.mode === "meeting" ? (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
                <span className="truncate text-[12.5px] font-semibold text-rose-700 dark:text-rose-300">
                  正在跨页持续会议录音 · {formatElapsed(globalRecorder.elapsedMs)}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const sid = globalRecorder.sessionId || activeIdRef.current;
                  await globalRecorder.stopRecording();
                  if (sid) {
                    setTranscriptDirty(false);
                    await loadMeetingDetail(sid);
                  }
                  setNotice("跨页会议录音已结束并汇总，点击「一键生成会议纪要」即可出稿。");
                }}
                className="pressable inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-rose-600 px-3 text-[12px] font-semibold text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>停止并汇总</span>
              </button>
            </div>
          ) : null}

          {interimLine ? (
            <p className="mt-2.5 rounded-xl bg-sky-500/10 px-3 py-2 text-[12px] italic text-fg-muted">
              正在识别：{interimLine}…
            </p>
          ) : null}
          <InlineErrorBanner message={error} onDismiss={() => setError("")} className="mt-2.5" />
          {notice ? (
            <p role="status" className="mt-2.5 rounded-xl bg-emerald-500/12 px-3 py-2 text-[12px] text-emerald-700 dark:text-emerald-300">
              {notice}
            </p>
          ) : null}
        </section>

        {/* 三页签：AI 会议纪要 | 语音原文 | 小组分享协作 */}
        <section className="liquid-glass-card p-4 sm:p-5" data-testid="meeting-workspace">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke/50 pb-3">
            <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-full bg-surface-muted/80 p-1 dark:bg-white/10">
              <button
                type="button"
                data-testid="meeting-tab-minutes"
                onClick={() => setActiveTab("minutes")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition",
                  activeTab === "minutes"
                    ? "liquid-glass-primary"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                AI 纪要
              </button>
              <button
                type="button"
                data-testid="meeting-tab-transcript"
                onClick={() => setActiveTab("transcript")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition",
                  activeTab === "transcript"
                    ? "liquid-glass-primary"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                语音原文{segments.length > 0 ? ` (${segments.length})` : ""}
              </button>
              <button
                type="button"
                data-testid="meeting-tab-collab"
                onClick={() => setActiveTab("collab")}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium transition",
                  activeTab === "collab"
                    ? "liquid-glass-primary"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                <Share2 className="h-3 w-3" />
                <span>分享协作</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {selectedId && segments.length > 0 && activeTab === "transcript" ? (
                <button
                  type="button"
                  data-testid="meeting-retranscribe-btn"
                  onClick={() => void handleRetranscribeMeeting()}
                  disabled={retranscribing || recording || working !== null}
                  className="liquid-glass-action !min-h-[32px] !px-2.5 !text-[11.5px] disabled:opacity-45"
                >
                  {retranscribing ? (
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                  ) : (
                    <Sparkles className="h-3 w-3 text-primary" />
                  )}
                  {retranscribing ? "识别中…" : "分人识别"}
                </button>
              ) : null}
              {selectedId ? (
                <button
                  type="button"
                  onClick={() => void loadMeetingDetail(selectedId)}
                  disabled={loadingDetail || working !== null}
                  className="liquid-glass-action !min-h-[32px] !px-2.5 !text-[11.5px]"
                >
                  <RefreshCw className={cn("h-3 w-3", loadingDetail && "animate-spin")} />
                  刷新
                </button>
              ) : null}
              {activeTab === "minutes" && minutesDraft.trim() ? (
                <>
                  <button
                    type="button"
                    onClick={copyMinutes}
                    className="liquid-glass-action !min-h-[32px] !px-2.5 !text-[11.5px]"
                  >
                    {copiedMinutes ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedMinutes ? "已复制" : "复制"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMinutes((v) => !v)}
                    className="liquid-glass-action !min-h-[32px] !px-2.5 !text-[11.5px]"
                  >
                    <Edit3 className="h-3 w-3" />
                    {editingMinutes ? "预览" : "编辑"}
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {activeTab === "minutes" ? (
            <div className="mt-4 space-y-4">
              {minutesDraft.trim() ? (
                editingMinutes ? (
                  <div className="space-y-3">
                    <textarea
                      id="meeting-minutes"
                      data-testid="meeting-minutes-input"
                      rows={11}
                      maxLength={30000}
                      value={minutesDraft}
                      onChange={(event) => setMinutesDraft(event.target.value)}
                      className="w-full rounded-2xl border border-white/70 bg-white/80 p-3.5 text-[13px] leading-6 text-fg outline-none focus:border-primary/40"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const savedMd = meetingDetail?.minutesMd || "";
                          if (minutesDraft !== savedMd) {
                            setDiscardMinutesConfirmOpen(true);
                          } else {
                            setEditingMinutes(false);
                          }
                        }}
                        className="liquid-glass-action !min-h-[38px]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        data-testid="meeting-save-btn"
                        disabled={working !== null}
                        onClick={() => void handleSaveManual()}
                        className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center rounded-xl px-4 text-[13px] font-medium"
                      >
                        {working === "save" ? "保存中…" : "保存修改"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4" data-testid="meeting-minutes-rendered">
                    <div className="rounded-2xl border border-white/65 bg-white/70 p-4">
                      <KatexMarkdown content={minutesDraft} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {selectedId ? <ExportButtons sessionId={selectedId} /> : null}
                        {selectedId ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setActiveTab("collab")}
                              className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
                            >
                              <Share2 className="h-3.5 w-3.5 text-primary" />
                              分享组员协作
                            </button>
                            <button
                              type="button"
                              onClick={() => setTopicModalOpen(true)}
                              className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
                            >
                              <FolderKanban className="h-3.5 w-3.5 text-violet-600" />
                              加入专题
                            </button>
                            <Link
                              href={`/reports/compose?meetingId=${encodeURIComponent(selectedId)}`}
                              className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                              合成报告
                            </Link>
                          </>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        data-testid="meeting-generate-btn"
                        disabled={!transcriptDraft.trim() || working !== null || recording}
                        onClick={() => void handleGenerateAndSave()}
                        className="liquid-glass-action !min-h-[36px] !text-[12.5px] disabled:opacity-45"
                      >
                        {working === "generate" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5 text-primary" />
                        )}
                        {working === "generate" ? "重新生成中…" : "重新生成纪要"}
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="rounded-2xl border border-dashed border-stroke/70 bg-white/45 px-4 py-8 text-center">
                  <Sparkles className="mx-auto h-7 w-7 text-primary/70" />
                  <p className="mt-2 text-[13.5px] font-medium text-fg">
                    {transcriptDraft.trim()
                      ? "语音原文已就绪，点击下方一键整理会议纪要"
                      : "录完音、导入音频或粘贴会议发言后，一键生成清晰纪要"}
                  </p>
                  <p className="mt-1 text-[11.5px] text-fg-subtle">
                    自动提炼「讨论要点 · 已定事项 · 行动项 · 待确认」并保存到笔记本
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      data-testid="meeting-generate-btn"
                      disabled={working !== null || recording}
                      onClick={() => void handleGenerateAndSave()}
                      className="liquid-glass-primary inline-flex min-h-[42px] items-center justify-center gap-2 rounded-2xl px-5 text-[13.5px] font-medium disabled:opacity-50"
                    >
                      {working === "generate" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {working === "generate" ? "AI 生成保存中…" : "一键生成会议纪要"}
                    </button>
                    {!transcriptDraft.trim() ? (
                      <button
                        type="button"
                        onClick={() => setActiveTab("transcript")}
                        className="liquid-glass-action !min-h-[42px] !rounded-2xl !px-4 !text-[13px]"
                      >
                        粘贴/查看原文
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ) : activeTab === "collab" ? (
            selectedId ? (
              <MeetingCollabPanel
                sessionId={selectedId}
                onSyncNotice={(msg) => setNotice(msg)}
              />
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-8 text-center text-[12.5px] text-fg-subtle">
                请先新建或选择一场会议，再生成小组分享协作链接。
              </div>
            )
          ) : (
            <div className="mt-4 space-y-3">
              {segments.length > 0 ? (
                <div className="rounded-2xl border border-white/60 bg-white/75 p-3 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                      整段会议录音 · {formatElapsed(Math.min(...segments.map((c) => c.startMs)))} –{" "}
                      {formatElapsed(Math.max(...segments.map((c) => c.endMs)))}
                    </span>
                    <button
                      type="button"
                      data-testid="meeting-clip-delete"
                      aria-label="删除整段会议录音"
                      onClick={() =>
                        setDeleteTarget({
                          kind: "clip",
                          clipId: segments[0].id,
                          startMs: Math.min(...segments.map((c) => c.startMs)),
                          endMs: Math.max(...segments.map((c) => c.endMs)),
                        })
                      }
                      disabled={recording}
                      className="rounded-lg p-1.5 text-fg-subtle hover:bg-rose-50 hover:text-danger disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {(mergedAudioUrl || segments.find((s) => s.audioUrl)?.audioUrl) ? (
                    <audio
                      ref={audioPlayerRef}
                      className="mt-2 h-9 w-full"
                      controls
                      preload="metadata"
                      src={mediaUrl(mergedAudioUrl || segments.find((s) => s.audioUrl)?.audioUrl)}
                    />
                  ) : null}
                </div>
              ) : null}

              {speakerTurnsCount > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-full bg-white/70 p-0.5 text-[11.5px]">
                    <button
                      type="button"
                      data-testid="meeting-view-speakers"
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
                      data-testid="meeting-view-editor"
                      onClick={() => setTranscriptViewMode("editor")}
                      className={cn(
                        "rounded-full px-3 py-1 font-medium transition",
                        transcriptViewMode === "editor" ? "liquid-glass-primary" : "text-fg-muted hover:text-fg",
                      )}
                    >
                      编辑原文
                    </button>
                  </div>
                </div>
              ) : null}

              {speakerTurnsCount > 0 && transcriptViewMode === "speakers" && selectedId ? (
                <SpeakerTranscript
                  sessionId={selectedId}
                  segments={segments}
                  onSeek={seekAudioTo}
                  onRenamed={async () => {
                    setTranscriptDirty(false);
                    await loadMeetingDetail(selectedId);
                  }}
                />
              ) : (
                <textarea
                  id="meeting-transcript"
                  data-testid="meeting-transcript-input"
                  rows={7}
                  maxLength={100000}
                  disabled={working !== null}
                  value={transcriptDraft}
                  onChange={(event) => {
                    setTranscriptDirty(true);
                    setTranscriptDraft(event.target.value);
                  }}
                  placeholder="录音停止后将自动用高精度声纹引擎分人转写；也可直接粘贴会议发言文字…"
                  className="w-full rounded-2xl border border-white/70 bg-white/80 p-3.5 text-[13px] leading-6 text-fg outline-none focus:border-primary/40"
                />
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="meeting-generate-from-transcript"
                  disabled={!transcriptDraft.trim() || working !== null || recording}
                  onClick={() => void handleGenerateAndSave()}
                  className="liquid-glass-primary inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-medium disabled:opacity-45"
                >
                  {working === "generate" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {working === "generate" ? "AI 生成保存中…" : "一键生成会议纪要"}
                </button>
                {selectedId && transcriptViewMode === "editor" ? (
                  <button
                    type="button"
                    disabled={working !== null}
                    onClick={() => void handleSaveManual()}
                    className="liquid-glass-action !min-h-[42px] !rounded-2xl !px-4 !text-[13px]"
                  >
                    保存原文
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </section>

        {/* 历史会议（点击进入） */}
        {meetings.length > 0 ? (
          <section className="liquid-glass-card rounded-3xl p-4 sm:p-5" data-testid="meeting-history-list">
            <h3 className="text-[13px] font-semibold text-fg-muted">历史会议 · 点击进入 ({meetings.length})</h3>
            <ul className="mt-2 divide-y divide-stroke/40">
              {meetings.map((item) => {
                const isCurrent = selectedId === item.id;
                return (
                  <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (recording) return;
                        setTranscriptDirty(false);
                        setSelectedId(item.id);
                        router.replace(`/meetings?id=${encodeURIComponent(item.id)}`);
                      }}
                      className={cn(
                        "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition",
                        isCurrent ? "bg-sky-50/80 text-primary font-medium" : "hover:bg-white/50 text-fg",
                      )}
                    >
                      <span className="min-w-0 truncate text-[13px]">{item.title}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-fg-subtle">
                        {formatDateTime(item.startedAt)}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${item.title}`}
                      onClick={() => setDeleteTarget({ kind: "meeting", meeting: item })}
                      disabled={recording}
                      className="rounded-lg p-1.5 text-fg-subtle hover:bg-red-50 hover:text-danger disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : loadingList ? (
          <p className="text-center text-[12px] text-fg-muted">正在加载历史会议…</p>
        ) : null}
      </div>

      {selectedId ? (
        <AddToTopicModal
          open={topicModalOpen}
          onClose={() => setTopicModalOpen(false)}
          itemType="meeting"
          itemId={selectedId}
          itemTitle={activeMeeting?.title ?? meetingDetail?.title ?? "小组研讨纪要"}
          itemSnippet="小组会议纪要与行动项"
        />
      ) : null}

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteMeetingOrClip}
        importance={deleteTarget?.kind === "meeting" ? "high" : "medium"}
        title={
          deleteTarget?.kind === "meeting"
            ? `删除会议「${deleteTarget.meeting.title}」？`
            : "删除这段会议录音？"
        }
        description={
          deleteTarget?.kind === "meeting"
            ? `包含 ${deleteTarget.meeting.audioSegmentCount ?? 0} 段会议录音、语音原文及已保存纪要，删除后无法恢复。`
            : deleteTarget?.kind === "clip"
              ? `时间段 ${formatElapsed(deleteTarget.startMs)}–${formatElapsed(deleteTarget.endMs)}，删除后将同步移除该段录音音频及转写内容。`
              : undefined
        }
      />
      <ConfirmDialog
        open={discardMinutesConfirmOpen}
        onClose={() => setDiscardMinutesConfirmOpen(false)}
        onConfirm={() => {
          setMinutesDraft(meetingDetail?.minutesMd || "");
          setEditingMinutes(false);
          setDiscardMinutesConfirmOpen(false);
        }}
        title="放弃未保存的纪要修改？"
        consequence="取消编辑将丢弃刚刚修改但尚未保存的纪要正文，恢复为上次保存的版本。"
        destructiveLabel="放弃修改"
        keepLabel="继续编辑"
      />
    </AppShell>
  );
}

/** 页面组件：渲染会议列表视图并管理页面交互状态。 */
export default function MeetingsPage() {
  return (
    <Suspense fallback={<p className="p-4">正在载入会议…</p>}>
      <MeetingsContent />
    </Suspense>
  );
}
