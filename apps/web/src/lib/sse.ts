"use client";

import { useEffect, useRef, useState } from "react";

import { parseProblem, resolveUrl, ApiError } from "./api";
import { authHeaders } from "./auth-session";

export type StreamPhase = "idle" | "connecting" | "streaming" | "done" | "error" | "aborted";

export interface CitationRef {
  evidenceId: string;
  noteBlockId?: string | null;
  audioSegmentId?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  pptPageNum?: number | null;
  resolvable?: boolean;
}

export interface WarningRef {
  code: string;
  message: string;
}

export interface StreamProgress {
  jobId: string;
  percent: number;
  status: string;
}

export interface StreamUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

export interface StreamState {
  phase: StreamPhase;
  thinking: string;
  tokens: string;
  citations: CitationRef[];
  warnings: WarningRef[];
  progress?: StreamProgress;
  errorCode?: string;
  message?: string;
  usage?: StreamUsage;
  latencyMs?: number;
  groundingRatio?: number;
}

export interface StreamOutcome {
  kind: "done" | "error" | "aborted";
  errorCode?: string;
  message?: string;
  usage?: StreamUsage;
  latencyMs?: number;
  groundingRatio?: number;
  finishReason?: string;
  truncated?: boolean;
}

type RawEvent = Record<string, unknown>;

export interface StreamConfig {
  firstChunkMs?: number;
  interChunkMs?: number;
  method?: "GET" | "POST";
  onEvent?: (event: RawEvent) => void;
  onMalformed?: (raw: string) => void;
}

export interface StreamHandle {
  readonly state: StreamPhase;
  abort: (reason?: "user" | "unmount" | "route") => void;
  done: Promise<StreamOutcome>;
}

const FIRST_CHUNK_MS = 30000;
const INTER_CHUNK_MS = 20000;

const EVENT_TYPES = new Set([
  "agent_step",
  "thinking",
  "token",
  "citation",
  "warning",
  "progress",
  "error",
  "done",
]);

interface StreamBudgetOverride {
  firstChunkMs?: number;
  interChunkMs?: number;
}

/** 读取预算override。 */
function readBudgetOverride(): StreamBudgetOverride | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { __SCHOLARPULSE_STREAM_BUDGET__?: StreamBudgetOverride })
    .__SCHOLARPULSE_STREAM_BUDGET__;
  return candidate && typeof candidate === "object" ? candidate : undefined;
}

/** 生成申请id。 */
function generateRequestId(): string {
  const cryptoObject = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObject?.randomUUID) return cryptoObject.randomUUID();
  return `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** 规范化phase。 */
function normalizePhase(value: string): string {
  return value;
}

/** 打开课堂事件流式读取。 */
export function openEventStream(
  path: string,
  body: unknown,
  config: StreamConfig,
  signal?: AbortSignal,
): StreamHandle {
  const controller = new AbortController();
  const override = readBudgetOverride();
  const firstChunkMs = override?.firstChunkMs ?? config.firstChunkMs ?? FIRST_CHUNK_MS;
  const interChunkMs = override?.interChunkMs ?? config.interChunkMs ?? INTER_CHUNK_MS;
  const method = config.method ?? "POST";

  let phase: StreamPhase = "connecting";
  let settled = false;
  let started = false;
  let decoder: TextDecoder | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let resolveDone: (outcome: StreamOutcome) => void = () => undefined;
  const done = new Promise<StreamOutcome>((resolve) => {
    resolveDone = resolve;
  });

  const clearWatchdog = () => {
    if (watchdog) {
      clearTimeout(watchdog);
      watchdog = null;
    }
  };

  const settle = (outcome: StreamOutcome, abortConnection: boolean) => {
    if (settled) return;
    settled = true;
    clearWatchdog();
    phase = outcome.kind === "done" ? "done" : outcome.kind === "aborted" ? "aborted" : "error";
    if (abortConnection) controller.abort();
    resolveDone(outcome);
  };

  const fail = (errorCode: string, message: string) => {
    if (settled) return;
    config.onEvent?.({ type: "error", errorCode, message });
    settle({ kind: "error", errorCode, message }, true);
  };

  const arm = (ms: number) => {
    clearWatchdog();
    watchdog = setTimeout(() => {
      fail("STREAM_INTERRUPTED", "服务响应超时，可重试；已接收内容会保留。");
    }, Math.max(1, ms));
  };

  const onFrame = (event: RawEvent) => {
    if (settled) return;
    const type = typeof event.type === "string" ? event.type : "";
    if (!EVENT_TYPES.has(type)) {
      config.onMalformed?.(JSON.stringify(event));
      return;
    }
    started = true;
    phase = "streaming";
    arm(interChunkMs);
    config.onEvent?.(event);
    if (type === "error") {
      settle(
        {
          kind: "error",
          errorCode: typeof event.errorCode === "string" ? event.errorCode : "STREAM_INTERRUPTED",
          message: typeof event.message === "string" ? event.message : "流式生成中断。",
        },
        true,
      );
      return;
    }
    if (type === "done") {
      settle(
        {
          kind: "done",
          usage: event.usage as StreamUsage | undefined,
          latencyMs: typeof event.latencyMs === "number" ? event.latencyMs : undefined,
          groundingRatio:
            typeof event.citationGroundingRatio === "number"
              ? event.citationGroundingRatio
              : undefined,
          finishReason: typeof event.finishReason === "string" ? event.finishReason : undefined,
          truncated: event.truncated === true,
        },
        true,
      );
    }
  };

  const onComment = () => {
    if (settled || !started) return;
    arm(interChunkMs);
  };

  const consume = async () => {
    arm(firstChunkMs);
    const url = resolveUrl(path);
    const headers = authHeaders({
      Accept: "text/event-stream",
      "X-Request-ID": generateRequestId(),
    }, url);
    const init: RequestInit = {
      method,
      headers,
      signal: controller.signal,
      cache: "no-store",
    };
    if (method === "POST") {
      headers.set("Content-Type", "application/json");
      init.body = JSON.stringify(body ?? {});
    }

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (settled) return;
      if (error instanceof Error && error.name === "AbortError") {
        settle({ kind: "aborted" }, false);
        return;
      }
      fail("NETWORK_UNREACHABLE", "无法连接流式服务，请确认后端已启动。");
      return;
    }

    if (!response.ok) {
      const apiError = await parseProblem(response);
      if (settled) return;
      fail(apiError.view.errorCode, apiError.view.detail);
      return;
    }

    if (!response.body) {
      fail("STREAM_INTERRUPTED", "流式响应体为空，可重试。");
      return;
    }

    const reader = response.body.getReader();
    decoder = new TextDecoder();
    let buffer = "";
    let dataLines: string[] = [];

    try {
      for (;;) {
        const { value, done: streamDone } = await reader.read();
        if (settled) {
          try {
            await reader.cancel();
          } catch {
            /* connection already closed */
          }
          return;
        }
        if (streamDone) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            const tailLine = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
            buffer = "";
            if (tailLine.startsWith("data:")) {
              dataLines.push(tailLine.slice(5).replace(/^ /, ""));
            }
          }
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex >= 0) {
          const rawLine = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

          if (line === "") {
            if (dataLines.length > 0) {
              const payload = dataLines.join("\n");
              dataLines = [];
              let event: RawEvent | null = null;
              try {
                const parsed = JSON.parse(payload) as unknown;
                if (parsed && typeof parsed === "object") event = parsed as RawEvent;
              } catch {
                event = null;
              }
              if (!event || !EVENT_TYPES.has(String(event.type))) {
                config.onMalformed?.(payload);
              } else {
                onFrame(event);
              }
              if (settled) return;
            }
          } else if (line.startsWith(":")) {
            onComment();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).replace(/^ /, ""));
          }

          newlineIndex = buffer.indexOf("\n");
        }
      }

      if (dataLines.length > 0 && !settled) {
        const payload = dataLines.join("\n");
        dataLines = [];
        try {
          const parsed = JSON.parse(payload) as RawEvent;
          if (parsed && typeof parsed === "object" && EVENT_TYPES.has(String(parsed.type))) {
            onFrame(parsed);
          } else {
            config.onMalformed?.(payload);
          }
        } catch {
          config.onMalformed?.(payload);
        }
      }

      if (!settled) {
        fail("STREAM_INTERRUPTED", "流式连接提前结束，可重试；已接收内容会保留。");
      }
    } catch (error) {
      if (settled) return;
      if (error instanceof Error && error.name === "AbortError") {
        settle({ kind: "aborted" }, false);
        return;
      }
      fail("STREAM_INTERRUPTED", "流式读取中断，可重试。");
    } finally {
      clearWatchdog();
    }
  };

  const externalAbort = () => abort("route");
  if (signal) {
    if (signal.aborted) {
      settle({ kind: "aborted" }, true);
    } else {
      signal.addEventListener("abort", externalAbort, { once: true });
    }
  }

  /** 主动中止当前 SSE 流式请求、触发中止态收敛并解绑外部 AbortSignal 监听。 */
  function abort(_reason: "user" | "unmount" | "route" = "user") {
    if (settled) return;
    settle({ kind: "aborted" }, true);
    if (signal) signal.removeEventListener("abort", externalAbort);
  }

  void consume();

  return {
    get state() {
      return normalizePhase(phase) as StreamPhase;
    },
    abort,
    done,
  };
}

/** 处理empty流式读取状态。 */
export function emptyStreamState(): StreamState {
  return {
    phase: "idle",
    thinking: "",
    tokens: "",
    citations: [],
    warnings: [],
  };
}

/** 处理reduce课堂事件。 */
function reduceEvent(previous: StreamState, event: RawEvent): StreamState {
  const type = String(event.type);
  switch (type) {
    case "thinking":
      return {
        ...previous,
        phase: "streaming",
        thinking: previous.thinking + (typeof event.delta === "string" ? event.delta : ""),
      };
    case "token":
      return {
        ...previous,
        phase: "streaming",
        tokens: previous.tokens + (typeof event.delta === "string" ? event.delta : ""),
      };
    case "citation":
      return {
        ...previous,
        phase: "streaming",
        citations: [
          ...previous.citations,
          {
            evidenceId: String(event.evidenceId ?? ""),
            noteBlockId: (event.noteBlockId as string | null | undefined) ?? null,
            audioSegmentId: (event.audioSegmentId as string | null | undefined) ?? null,
            audioStartMs: (event.audioStartMs as number | null | undefined) ?? null,
            audioEndMs: (event.audioEndMs as number | null | undefined) ?? null,
            pptPageNum: (event.pptPageNum as number | null | undefined) ?? null,
            resolvable: event.resolvable !== false,
          },
        ],
      };
    case "warning":
      return {
        ...previous,
        phase: "streaming",
        warnings: [
          ...previous.warnings,
          { code: String(event.code ?? "WARNING"), message: String(event.message ?? "") },
        ],
      };
    case "progress": {
      const current = previous.progress?.percent ?? 0;
      const next = typeof event.percent === "number" ? event.percent : current;
      return {
        ...previous,
        phase: previous.phase === "connecting" ? "streaming" : previous.phase,
        progress: {
          jobId: String(event.jobId ?? previous.progress?.jobId ?? ""),
          percent: Math.max(current, Math.min(100, Math.max(0, next))),
          status: String(event.status ?? previous.progress?.status ?? ""),
        },
      };
    }
    case "error":
      return {
        ...previous,
        phase: "error",
        errorCode: String(event.errorCode ?? "STREAM_INTERRUPTED"),
        message: String(event.message ?? "流式生成中断。"),
      };
    case "done":
      return {
        ...previous,
        phase: "done",
        usage: event.usage as StreamUsage | undefined,
        latencyMs: typeof event.latencyMs === "number" ? event.latencyMs : undefined,
        groundingRatio:
          typeof event.citationGroundingRatio === "number"
            ? event.citationGroundingRatio
            : previous.groundingRatio,
      };
    default:
      return previous;
  }
}

/** React Hook：管理课堂事件流式读取状态与副作用。 */
export function useEventStream(
  path: string | null,
  body: unknown,
  config: StreamConfig,
): { state: StreamState; abort: () => void; retry: () => void } {
  const [state, setState] = useState<StreamState>(emptyStreamState);
  const [attempt, setAttempt] = useState(0);
  const handleRef = useRef<StreamHandle | null>(null);
  const bodyRef = useRef(body);
  const configRef = useRef(config);
  bodyRef.current = body;
  configRef.current = config;

  useEffect(() => {
    if (!path) {
      setState(emptyStreamState());
      return;
    }
    let cancelled = false;
    setState({ ...emptyStreamState(), phase: "connecting" });

    const handle = openEventStream(
      path,
      bodyRef.current,
      {
        firstChunkMs: configRef.current.firstChunkMs,
        interChunkMs: configRef.current.interChunkMs,
        method: configRef.current.method,
        onEvent: (event) => {
          if (cancelled) return;
          configRef.current.onEvent?.(event);
          setState((previous) => reduceEvent(previous, event));
        },
        onMalformed: (raw) => configRef.current.onMalformed?.(raw),
      },
    );
    handleRef.current = handle;

    void handle.done.then((outcome) => {
      if (cancelled) return;
      setState((previous) => {
        if (previous.phase === "done" || previous.phase === "error" || previous.phase === "aborted") {
          return previous;
        }
        if (outcome.kind === "aborted") return { ...previous, phase: "aborted" };
        if (outcome.kind === "error") {
          return {
            ...previous,
            phase: "error",
            errorCode: outcome.errorCode ?? previous.errorCode,
            message: outcome.message ?? previous.message,
          };
        }
        return {
          ...previous,
          phase: "done",
          usage: outcome.usage ?? previous.usage,
          latencyMs: outcome.latencyMs ?? previous.latencyMs,
          groundingRatio: outcome.groundingRatio ?? previous.groundingRatio,
        };
      });
    });

    return () => {
      cancelled = true;
      handle.abort("unmount");
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [path, attempt]);

  const abort = () => {
    handleRef.current?.abort("user");
    setState((previous) =>
      previous.phase === "done" || previous.phase === "error" || previous.phase === "aborted"
        ? previous
        : { ...previous, phase: "aborted" },
    );
  };

  const retry = () => setAttempt((value) => value + 1);

  return { state, abort, retry };
}

/** 判断是否后端接口错误。 */
export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
