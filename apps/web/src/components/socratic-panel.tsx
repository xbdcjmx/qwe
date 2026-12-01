"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, ImagePlus, Lightbulb, Send, ShieldCheck } from "lucide-react";

import { CopyMessageButton } from "@/components/copy-message-button";
import { ErrorRouting } from "@/components/error-routing";
import { MasteryCheckCard } from "@/components/mastery-check-card";
import { apiFetch, toApiError, type ApiError } from "@/lib/api";
import { useEventStream } from "@/lib/sse";
import type { SocraticAnswer } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SocraticPanelProps {
  noteBlockId?: string | null;
  sessionId?: string | null;
}

interface HintEntry {
  level: number;
  hintMd: string;
  explanationMd?: string;
  firstErrorStep?: string;
  errorType?: string;
  source: "stream" | "sync";
}

interface SocraticPayload {
  derivationText: string | null;
  imageBase64: string | null;
  mimeType: string;
  hintLevel: number;
  noteBlockId: string | null;
  sessionId: string | null;
}

/** UI 组件：渲染socraticpanel界面与交互。 */
export function SocraticPanel({ noteBlockId, sessionId }: SocraticPanelProps) {
  const [text, setText] = useState("");
  const [hintLevel, setHintLevel] = useState(1);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState("image/png");
  const [imageName, setImageName] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [entries, setEntries] = useState<HintEntry[]>([]);
  const [nextAvailable, setNextAvailable] = useState(true);
  const [mode, setMode] = useState<"idle" | "stream" | "fallback">("idle");
  const [payload, setPayload] = useState<SocraticPayload | null>(null);
  const [pendingLevel, setPendingLevel] = useState<number | null>(null);
  const [thinking, setThinking] = useState("");
  const [hintsHiddenForCheck, setHintsHiddenForCheck] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const fallbackTriggeredRef = useRef(false);

  const stream = useEventStream(
    mode === "stream" ? "/tutor/socratic/stream" : null,
    payload ?? {},
    {},
  );

  const loadImage = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setError(toApiError(new Error("图片超过 10MB 限制。")));
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const [, base64] = dataUrl.split(",", 2);
      setImageBase64(base64 || null);
      setImageMime(file.type || "image/png");
      setImageName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const appendEntry = (entry: HintEntry) => {
    setEntries((previous) => {
      const rest = previous.filter((item) => item.level !== entry.level);
      return [...rest, entry].sort((a, b) => a.level - b.level);
    });
  };

  const runSyncFallback = async (requestPayload: SocraticPayload) => {
    setMode("fallback");
    setError(null);
    try {
      const answer = await apiFetch<SocraticAnswer>("/tutor/socratic", {
        method: "POST",
        body: JSON.stringify(requestPayload),
      });
      appendEntry({
        level: requestPayload.hintLevel,
        hintMd: answer.hintMd,
        explanationMd: answer.explanationMd,
        firstErrorStep: answer.firstErrorStep,
        errorType: answer.errorType,
        source: "sync",
      });
      setNextAvailable(answer.nextHintAvailable);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setMode("idle");
      setPendingLevel(null);
    }
  };

  const requestHint = (level: number) => {
    if (!text.trim() && !imageBase64) {
      setError(toApiError(new Error("请输入推导文本或上传手写推导照片。")));
      return;
    }
    const requestPayload: SocraticPayload = {
      derivationText: text.trim() || null,
      imageBase64: imageBase64 || null,
      mimeType: imageMime,
      hintLevel: level,
      noteBlockId: noteBlockId || null,
      sessionId: sessionId || null,
    };
    setError(null);
    setThinking("");
    setPayload(requestPayload);
    setPendingLevel(level);
    fallbackTriggeredRef.current = false;
    setMode("stream");
    if (mode === "stream") stream.retry();
  };

  useEffect(() => {
    if (mode !== "stream" || pendingLevel === null) return;
    if (stream.state.phase === "done") {
      appendEntry({
        level: pendingLevel,
        hintMd: stream.state.tokens || stream.state.thinking,
        source: "stream",
      });
      setThinking(stream.state.thinking);
      setNextAvailable(pendingLevel < 3);
      setMode("idle");
      setPendingLevel(null);
      return;
    }
    if (stream.state.phase === "error" && payload && !fallbackTriggeredRef.current) {
      fallbackTriggeredRef.current = true;
      void runSyncFallback(payload);
    }
  }, [mode, pendingLevel, payload, stream.state.phase, stream.state.thinking, stream.state.tokens]);

  const busy = mode === "stream" || mode === "fallback";

  return (
    <section className="card p-4 sm:p-5" data-testid="socratic-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-lg font-semibold">推导纠错工作台</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
          <ShieldCheck className="h-3.5 w-3.5" />
          启发式纠错
        </span>
      </div>

      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        placeholder="粘贴你的推导，例如：设 L(w)=..., 对 w 求导得 ..."
        className="mt-3 w-full rounded-xl border border-stroke bg-surface p-3 text-[12px] leading-6 outline-none focus:border-primary"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void loadImage(file);
          }}
        />
        <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost !px-3 !py-1.5 !text-[11px]">
          <ImagePlus className="h-3.5 w-3.5" />
          {imageName ? imageName.slice(0, 18) : "上传手写推导"}
        </button>
        <div className="flex items-center rounded-lg border border-stroke bg-surface-muted/50 p-0.5 text-[11px]">
          {[1, 2, 3].map((level) => (
            <button
              key={level}
              type="button"
              data-testid={`hint-level-${level}`}
              onClick={() => setHintLevel(level)}
              className={cn(
                "rounded-md px-2.5 py-1 font-mono transition-colors",
                hintLevel === level ? "bg-surface font-medium text-fg shadow-xs" : "text-fg-subtle hover:text-fg",
              )}
            >
              {`提示 ${level}`}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="socratic-submit"
          onClick={() => requestHint(hintLevel)}
          disabled={busy}
          className="btn-primary !min-h-[34px] !px-3.5 !py-1 !text-[12px] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
          {busy ? "分析中…" : `请求提示 ${hintLevel}`}
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-fg-subtle">
        阶梯引导：第 1 级指出步骤，第 2 级提示方向，第 3 级给出推导。
        <span className="ml-1 font-mono text-fg" data-testid="socratic-mode">
          {mode === "fallback" ? "备用" : mode === "stream" ? "推导中" : "就绪"}
        </span>
      </p>

      <ErrorRouting error={error} onRetry={() => requestHint(hintLevel)} />

      {mode === "stream" && thinking ? (
        <details className="mt-3 rounded-lg border border-stroke bg-surface-muted/40 px-3 py-2 text-[12px]">
          <summary className="cursor-pointer font-medium text-fg-muted">思考过程</summary>
          <p className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-fg-subtle">
            {thinking}
          </p>
        </details>
      ) : null}

      {entries.length > 0 ? (
        <div className="mt-4 space-y-3" data-testid="socratic-entries">
          {!hintsHiddenForCheck ? (
            <>
              {entries.map((entry) => (
                <div
                  key={entry.level}
                  data-testid={`socratic-hint-${entry.level}`}
                  className="rounded-lg border border-stroke bg-surface p-3.5"
                >
                  <p className="inline-flex items-center gap-1 font-mono text-[11px] text-fg-muted">
                    <Lightbulb className="h-3 w-3 text-warning" /> 提示 {entry.level}
                    <span className="ml-1 rounded-md border border-stroke bg-surface-muted px-1.5 font-mono text-[10px] text-fg-subtle">
                      {entry.source === "stream" ? "实时引导" : "同步解答"}
                    </span>
                  </p>
                  {entry.firstErrorStep ? (
                    <p className="mt-1.5 font-mono text-[12px] leading-relaxed text-fg">
                      {entry.firstErrorStep}
                    </p>
                  ) : null}
                  <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed text-fg">
                    {entry.hintMd || "（本层没有返回内容）"}
                  </p>
                  {entry.hintMd && (
                    <CopyMessageButton
                      label="复制助教提示"
                      text={[entry.hintMd, entry.explanationMd].filter(Boolean).join("\n\n")}
                    />
                  )}
                  {entry.explanationMd ? (
                    <details className="mt-2 text-[12px]">
                      <summary className="cursor-pointer font-mono text-[11px] text-fg-subtle">展开解释</summary>
                      <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-fg-muted">
                        {entry.explanationMd}
                      </p>
                    </details>
                  ) : null}
                  {entry.level === 3 ? (
                    <p className="mt-2 inline-flex items-center gap-1 rounded-md border border-warning-border bg-warning-soft px-2 py-0.5 font-mono text-[10px] text-warning">
                      <AlertTriangle className="h-3 w-3" />
                      已到最高提示等级
                    </p>
                  ) : null}
                </div>
              ))}
              <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                <span>逐级揭示，不越级</span>
                <button
                  type="button"
                  data-testid="socratic-next"
                  disabled={!nextAvailable || hintLevel >= 3 || busy}
                  onClick={() => {
                    const next = Math.min(3, hintLevel + 1);
                    setHintLevel(next);
                    requestHint(next);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  进入下一层提示
                </button>
              </div>
            </>
          ) : null}

          <MasteryCheckCard
            sourceProblemMd={text.trim() || entries[0]?.hintMd || "推导检验"}
            firstErrorStep={entries[entries.length - 1]?.firstErrorStep}
            sessionId={sessionId}
            noteBlockId={noteBlockId}
            onHintsHiddenChange={setHintsHiddenForCheck}
          />
        </div>
      ) : null}

      {entries.length === 0 && !error ? (
        <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-surface px-3 py-2 text-[10.5px] leading-4 text-fg-subtle">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          若尚未在「我的 → 模型与 API 设置」配置 AI 模型，系统不会编造定位结果。
        </p>
      ) : null}
    </section>
  );
}