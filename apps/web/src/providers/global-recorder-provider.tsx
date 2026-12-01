"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { typedCall, uploadFile } from "@/lib/api";
import { isOnline, requestMicrophoneStream } from "@/lib/device";
import { hapticStartRecord, hapticStopRecord, hapticTap, hapticWarning } from "@/lib/haptics";
import { enqueueCapture, syncOutbox } from "@/lib/offline-queue";

export type RecorderStatus = "idle" | "recording" | "paused";
export type RecorderMode = "capture" | "meeting";

const CHUNK_SECONDS = 8;

export interface AdoptWebRecordingInput {
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  mode: RecorderMode;
  returnHref: string;
  stream: MediaStream;
  elapsedMs: number;
  offsetMs: number;
}

export interface ExternalRecorderSyncInput {
  status: RecorderStatus;
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  mode: RecorderMode;
  returnHref: string;
  elapsedMs: number;
}

interface GlobalRecorderContextType {
  status: RecorderStatus;
  mode: RecorderMode;
  returnHref: string;
  isExternal: boolean;
  sessionId: string | null;
  sessionTitle: string;
  courseName: string;
  elapsedMs: number;
  chunksSent: number;
  analyserNode: AnalyserNode | null;
  startRecording: (
    sessionId: string,
    sessionTitle?: string,
    courseName?: string,
    mode?: RecorderMode,
    returnHref?: string,
  ) => Promise<void>;
  adoptWebRecording: (input: AdoptWebRecordingInput) => Promise<void>;
  syncExternalRecorder: (input: ExternalRecorderSyncInput) => void;
  clearExternalRecorder: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => Promise<void>;
  tagDoubt: (label?: string) => Promise<void>;
}

const GlobalRecorderContext = createContext<GlobalRecorderContextType | null>(null);

/** UI 组件：渲染全局跨页录音器上下文提供器（支持 Web 切页接力与原生后台保活状态同步）。 */
export function GlobalRecorderProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [mode, setMode] = useState<RecorderMode>("capture");
  const [returnHref, setReturnHref] = useState("/capture");
  const [isExternal, setIsExternal] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState("随堂录音");
  const [courseName, setCourseName] = useState("未分配课程");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [chunksSent, setChunksSent] = useState(0);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  const sampleChunksRef = useRef<Float32Array[]>([]);
  const totalSamplesRef = useRef(0);
  const sentSamplesRef = useRef(0);
  const offsetMsRef = useRef(0);
  const sampleRateRef = useRef(16000);
  const startTimeRef = useRef(0);
  const accumulatedMsRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const speechBufferRef = useRef<string>("");
  const speechRecognitionRef = useRef<any>(null);

  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = sessionId;
  const statusRef = useRef<RecorderStatus>(status);
  statusRef.current = status;
  const isExternalRef = useRef<boolean>(isExternal);
  isExternalRef.current = isExternal;

  const flushChunk = useCallback(async () => {
    const curSessionId = sessionIdRef.current;
    if (!curSessionId) return;
    const chunks = sampleChunksRef.current;
    if (chunks.length === 0) return;

    const chunkSamples = totalSamplesRef.current;
    const rate = sampleRateRef.current || 16000;
    const startMs = offsetMsRef.current + Math.round((sentSamplesRef.current / rate) * 1000);
    const endMs =
      offsetMsRef.current + Math.round(((sentSamplesRef.current + chunkSamples) / rate) * 1000);
    sentSamplesRef.current += chunkSamples;

    sampleChunksRef.current = [];
    totalSamplesRef.current = 0;

    try {
      const { encodeWav } = await import("@/lib/audio");
      const blob = encodeWav(chunks, rate, 16000);
      const clientTranscript = speechBufferRef.current.trim();
      if (clientTranscript) {
        speechBufferRef.current = "";
      }
      const filename = `chunk-${startMs}-${endMs}.wav`;
      const form = new FormData();
      form.append("audio", blob, filename);
      form.append("start_ms", String(startMs));
      form.append("end_ms", String(endMs));
      if (clientTranscript) {
        form.append("transcript", clientTranscript);
      }
      try {
        await uploadFile(`/sessions/${encodeURIComponent(curSessionId)}/audio-chunk`, form);
        setChunksSent((prev) => prev + 1);
      } catch {
        // 离线或弱网时自动落本地队列，避免丢失录音分片
        await enqueueCapture({
          sessionId: curSessionId,
          kind: "audio",
          endpoint: `/sessions/${curSessionId}/audio-chunk`,
          blob,
          filename,
          payload: {
            startMs,
            endMs,
            ...(clientTranscript ? { transcript: clientTranscript } : {}),
          },
        });
        setChunksSent((prev) => prev + 1);
      }
    } catch (err) {
      console.warn("[GlobalRecorder] Upload chunk failed:", err);
    }
  }, []);

  const stopRecording = useCallback(async () => {
    if (statusRef.current === "idle") return;
    const wasExternal = isExternalRef.current;
    const curSessionId = sessionIdRef.current;
    setStatus("idle");
    setIsExternal(false);
    isExternalRef.current = false;
    hapticStopRecord();

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (!wasExternal) {
      await flushChunk();

      try {
        speechRecognitionRef.current?.stop();
      } catch {}
      speechRecognitionRef.current = null;
      speechBufferRef.current = "";

      try {
        processorRef.current?.disconnect();
        sourceRef.current?.disconnect();
        streamRef.current?.getTracks().forEach((track) => track.stop());
        await audioContextRef.current?.close();
      } catch (e) {
        console.warn("[GlobalRecorder] teardown error:", e);
      }

      if (curSessionId && isOnline()) {
        void typedCall(`/sessions/${encodeURIComponent(curSessionId)}`, {
          method: "PATCH",
          body: JSON.stringify({ endedAt: new Date().toISOString() }),
        }).catch(() => null);
        void syncOutbox().catch(() => null);
      }
    }

    processorRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    audioContextRef.current = null;
    analyserRef.current = null;
    setAnalyserNode(null);

    sampleChunksRef.current = [];
    totalSamplesRef.current = 0;
    sentSamplesRef.current = 0;
    offsetMsRef.current = 0;
    accumulatedMsRef.current = 0;
    setElapsedMs(0);
  }, [flushChunk]);

  const pauseRecording = useCallback(() => {
    if (statusRef.current !== "recording" || isExternalRef.current) return;
    setStatus("paused");
    hapticTap();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    accumulatedMsRef.current += Date.now() - startTimeRef.current;
    if (audioContextRef.current && audioContextRef.current.state === "running") {
      void audioContextRef.current.suspend();
    }
  }, []);

  const resumeRecording = useCallback(() => {
    if (statusRef.current !== "paused" || isExternalRef.current) return;
    setStatus("recording");
    hapticTap();
    startTimeRef.current = Date.now();
    timerRef.current = window.setInterval(() => {
      setElapsedMs(accumulatedMsRef.current + (Date.now() - startTimeRef.current));
    }, 250);
    if (audioContextRef.current && audioContextRef.current.state === "suspended") {
      void audioContextRef.current.resume();
    }
  }, []);

  const attachMediaStream = useCallback(
    async (
      stream: MediaStream,
      targetSessionId: string,
      targetTitle: string,
      targetCourse: string,
      targetMode: RecorderMode,
      targetReturnHref: string,
      initialElapsedMs: number,
      initialOffsetMs: number,
    ) => {
      setIsExternal(false);
      isExternalRef.current = false;
      setSessionId(targetSessionId);
      sessionIdRef.current = targetSessionId;
      setSessionTitle(targetTitle);
      setCourseName(targetCourse);
      setMode(targetMode);
      setReturnHref(targetReturnHref);
      setChunksSent(0);
      setElapsedMs(initialElapsedMs);
      sampleChunksRef.current = [];
      totalSamplesRef.current = 0;
      sentSamplesRef.current = 0;
      offsetMsRef.current = initialOffsetMs;
      accumulatedMsRef.current = initialElapsedMs;

      streamRef.current = stream;
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtor();
      if (audioContext.state === "suspended") await audioContext.resume();
      audioContextRef.current = audioContext;
      sampleRateRef.current = audioContext.sampleRate || 16000;

      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;

      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      setAnalyserNode(analyser);

      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (statusRef.current !== "recording") return;
        const inputData = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(inputData.length);
        copy.set(inputData);
        sampleChunksRef.current.push(copy);
        totalSamplesRef.current += copy.length;

        if (totalSamplesRef.current >= sampleRateRef.current * CHUNK_SECONDS) {
          void flushChunk();
        }
      };

      source.connect(analyser);
      analyser.connect(processor);
      if (typeof audioContext.createGain === "function") {
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(audioContext.destination);
      } else {
        processor.connect(audioContext.destination);
      }

      if (typeof window !== "undefined") {
        const SpeechRec =
          (window as any).SpeechRecognition ||
          (window as any).webkitSpeechRecognition;
        if (SpeechRec) {
          try {
            const rec = new SpeechRec();
            rec.lang = "zh-CN";
            rec.continuous = true;
            rec.interimResults = true;
            rec.onresult = (e: any) => {
              let text = "";
              for (let i = 0; i < e.results.length; i++) {
                text += e.results[i][0].transcript;
              }
              speechBufferRef.current = text;
            };
            rec.onerror = () => null;
            rec.start();
            speechRecognitionRef.current = rec;
          } catch {}
        }
      }

      statusRef.current = "recording";
      setStatus("recording");
      startTimeRef.current = Date.now();
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = window.setInterval(() => {
        setElapsedMs(accumulatedMsRef.current + (Date.now() - startTimeRef.current));
      }, 250);
    },
    [flushChunk],
  );

  const startRecording = useCallback(
    async (
      targetSessionId: string,
      targetTitle = "随堂录音",
      targetCourse = "未分配课程",
      targetMode: RecorderMode = "capture",
      targetReturnHref = "/capture",
    ) => {
      if (statusRef.current !== "idle") {
        await stopRecording();
      }
      hapticStartRecord();
      const stream = await requestMicrophoneStream();
      await attachMediaStream(
        stream,
        targetSessionId,
        targetTitle,
        targetCourse,
        targetMode,
        targetReturnHref,
        0,
        0,
      );
    },
    [attachMediaStream, stopRecording],
  );

  const adoptWebRecording = useCallback(
    async (input: AdoptWebRecordingInput) => {
      if (statusRef.current !== "idle" && !isExternalRef.current) {
        await stopRecording();
      }
      await attachMediaStream(
        input.stream,
        input.sessionId,
        input.sessionTitle || "随堂录音",
        input.courseName || "未分配课程",
        input.mode,
        input.returnHref,
        Math.max(0, input.elapsedMs),
        Math.max(0, input.offsetMs),
      );
    },
    [attachMediaStream, stopRecording],
  );

  const syncExternalRecorder = useCallback((input: ExternalRecorderSyncInput) => {
    setIsExternal(true);
    isExternalRef.current = true;
    setSessionId(input.sessionId);
    sessionIdRef.current = input.sessionId;
    setSessionTitle(input.sessionTitle || "随堂录音");
    setCourseName(input.courseName || "未分配课程");
    setMode(input.mode);
    setReturnHref(input.returnHref);
    accumulatedMsRef.current = Math.max(0, input.elapsedMs);
    setElapsedMs(Math.max(0, input.elapsedMs));
    statusRef.current = input.status;
    setStatus(input.status);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (input.status === "recording") {
      startTimeRef.current = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedMs(accumulatedMsRef.current + (Date.now() - startTimeRef.current));
      }, 500);
    }
  }, []);

  const clearExternalRecorder = useCallback(() => {
    if (!isExternalRef.current) return;
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsExternal(false);
    isExternalRef.current = false;
    statusRef.current = "idle";
    setStatus("idle");
    setElapsedMs(0);
  }, []);

  const tagDoubt = useCallback(
    async (label = "此处有疑问") => {
      const curSessionId = sessionIdRef.current;
      if (!curSessionId) return;
      hapticWarning();
      const atMs = Math.max(0, Math.round(elapsedMs));
      try {
        await typedCall(`/sessions/${encodeURIComponent(curSessionId)}/doubt-marker`, {
          method: "POST",
          body: JSON.stringify({
            atMs,
            label,
            note: "",
          }),
        });
      } catch {
        try {
          await enqueueCapture({
            sessionId: curSessionId,
            kind: "doubt",
            endpoint: `/sessions/${curSessionId}/doubt-marker`,
            payload: { atMs, label, note: "" },
          });
        } catch (err) {
          console.warn("[GlobalRecorder] tag doubt failed:", err);
        }
      }
    },
    [elapsedMs],
  );

  // Web 端正在录音时关闭或刷新浏览器标签给出保护提示
  useEffect(() => {
    if (status === "idle" || isExternal) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "当前正在录音，离开页面可能导致未保存的语音中断。";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isExternal, status]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  return (
    <GlobalRecorderContext.Provider
      value={{
        status,
        mode,
        returnHref,
        isExternal,
        sessionId,
        sessionTitle,
        courseName,
        elapsedMs,
        chunksSent,
        analyserNode,
        startRecording,
        adoptWebRecording,
        syncExternalRecorder,
        clearExternalRecorder,
        pauseRecording,
        resumeRecording,
        stopRecording,
        tagDoubt,
      }}
    >
      {children}
    </GlobalRecorderContext.Provider>
  );
}

/** React Hook：管理全局录音器状态与跨页保活。 */
export function useGlobalRecorder() {
  const context = useContext(GlobalRecorderContext);
  if (!context) {
    throw new Error("useGlobalRecorder must be used within GlobalRecorderProvider");
  }
  return context;
}
