"use client";

import type { PluginListenerHandle } from "@capacitor/core";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Loader2,
  Mic,
  Share2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { errorMessage, typedCall, typedCallRaw, uploadAgentAttachment } from "@/lib/api";
import { decodeAudioToWavChunks } from "@/lib/audio";
import { accountStorageKey } from "@/lib/auth-session";
import {
  getShareIntentPlugin,
  PENDING_AGENT_SHARE_KEY,
  readNativeFileAsFile,
  type SharedImportBatch,
  type SharedImportItem,
  type SharedImportKind,
} from "@/lib/native-capabilities";
import type { AttachmentUploadOut, Course, SessionSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { queryKeys } from "@/queries/keys";

type ShareTarget = "courseware" | "classroom" | "agent";

/** 格式化字节大小。 */
function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "未知大小";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 处理kindmeta。 */
function kindMeta(kind: SharedImportKind) {
  switch (kind) {
    case "ppt":
      return { label: "PPT", badge: "bg-orange-50 text-orange-700 border-orange-200/80", Icon: FileSpreadsheet };
    case "pdf":
      return { label: "PDF", badge: "bg-rose-50 text-rose-700 border-rose-200/80", Icon: FileText };
    case "image":
      return { label: "图片", badge: "bg-sky-50 text-sky-700 border-sky-200/80", Icon: FileImage };
    case "audio":
      return { label: "音频", badge: "bg-emerald-50 text-emerald-700 border-emerald-200/80", Icon: FileAudio };
    case "text":
      return { label: "文本", badge: "bg-violet-50 text-violet-700 border-violet-200/80", Icon: FileText };
    default:
      return { label: "文件", badge: "bg-slate-100 text-slate-700 border-slate-200/80", Icon: FileText };
  }
}

/** 处理defaulttargetitems。 */
function defaultTargetForItems(items: SharedImportItem[]): ShareTarget {
  if (items.some((item) => item.kind === "ppt" || item.kind === "pdf")) return "courseware";
  if (items.some((item) => item.kind === "image" || item.kind === "audio")) return "classroom";
  return "agent";
}

/** 处理recordable课堂实录列表。 */
function recordableSessions(items: SessionSummary[]) {
  return items.filter(
    (item) => item.sessionMode !== "assistant_notes" && item.sessionMode !== "assistant_cards",
  );
}

/** UI 组件：渲染分享导入导入模态框界面与交互。 */
export function ShareImportModal() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [batch, setBatch] = useState<SharedImportBatch | null>(null);
  const [target, setTarget] = useState<ShareTarget>("courseware");
  const [courses, setCourses] = useState<Course[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  // 课件仓库表单状态
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [customCourseName, setCustomCourseName] = useState("");
  const [folderName, setFolderName] = useState("系统分享导入");

  // 当前课堂表单状态
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [courseMenuOpen, setCourseMenuOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [doneResult, setDoneResult] = useState<{
    message: string;
    destinationHref: string;
    destinationLabel: string;
  } | null>(null);

  const openBatch = useCallback((incoming: SharedImportBatch | null) => {
    if (!incoming || !Array.isArray(incoming.items) || incoming.items.length === 0) return;
    setBatch(incoming);
    setTarget(defaultTargetForItems(incoming.items));
    setErrorText(null);
    setProgressText(null);
    setDoneResult(null);
  }, []);

  // 监听原生通知栏点击跳转到录音页 + 原生系统分享接收（冷启动 & 热启动）+ 测试事件
  useEffect(() => {
    let disposed = false;
    const handles: PluginListenerHandle[] = [];

    const sharePlugin = getShareIntentPlugin();

    const checkPendingShare = async () => {
      if (!sharePlugin) return;
      try {
        const pending = await sharePlugin.getPendingShare();
        if (!disposed && pending?.items?.length > 0) {
          openBatch(pending);
        }
      } catch {
        /* 忽略未注册或离线状态 */
      }
    };

    void checkPendingShare();

    if (sharePlugin) {
      void sharePlugin
        .addListener("shareReceived", (incoming) => {
          if (!disposed) openBatch(incoming);
        })
        .then((h) => {
          if (disposed) void h.remove();
          else handles.push(h);
        })
        .catch(() => null);
    }

    const onAppActive = (event: Event) => {
      const isActive = (event as CustomEvent).detail?.isActive !== false;
      if (isActive) {
        void checkPendingShare();
      }
    };

    const onCustomIncomingShare = (event: Event) => {
      const detail = (event as CustomEvent<SharedImportBatch>).detail;
      if (detail) openBatch(detail);
    };

    window.addEventListener("scholarpulse:app-active", onAppActive);
    window.addEventListener("scholarpulse:incoming-share", onCustomIncomingShare);

    return () => {
      disposed = true;
      window.removeEventListener("scholarpulse:app-active", onAppActive);
      window.removeEventListener("scholarpulse:incoming-share", onCustomIncomingShare);
      for (const h of handles) {
        void h.remove();
      }
    };
  }, [openBatch, router]);

  // 弹窗打开时按需拉取课程和课堂列表
  useEffect(() => {
    if (!batch) return;
    let cancelled = false;
    void Promise.all([
      typedCall<Course[]>("/courses").catch(() => [] as Course[]),
      typedCall<SessionSummary[]>("/sessions").catch(() => [] as SessionSummary[]),
    ]).then(([courseRows, sessionRows]) => {
      if (cancelled) return;
      const safeCourses = Array.isArray(courseRows) ? courseRows : [];
      const safeSessions = recordableSessions(Array.isArray(sessionRows) ? sessionRows : []);
      setCourses(safeCourses);
      setSessions(safeSessions);
      setSelectedCourseId((prev) => prev || safeCourses[0]?.id || "");
      setSelectedSessionId((prev) => prev || safeSessions[0]?.id || "");
    });
    return () => {
      cancelled = true;
    };
  }, [batch]);

  const items = useMemo(() => batch?.items ?? [], [batch]);
  const coursewareEligibleCount = useMemo(
    () => items.filter((item) => item.kind === "ppt" || item.kind === "pdf").length,
    [items],
  );
  const classroomEligibleCount = useMemo(
    () => items.filter((item) => item.kind !== "other").length,
    [items],
  );

  const dismissModal = useCallback(async () => {
    const sharePlugin = getShareIntentPlugin();
    const currentBatchId = batch?.batchId ?? undefined;
    setBatch(null);
    setDoneResult(null);
    setErrorText(null);
    setProgressText(null);
    if (sharePlugin && currentBatchId) {
      await sharePlugin.clearPendingShare({ batchId: currentBatchId }).catch(() => null);
    }
  }, [batch?.batchId]);

  useEffect(() => {
    if (!batch) return;
    const dialogId = "share-import-modal";
    pushDialog(dialogId, () => {
      if (!submitting) void dismissModal();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        void dismissModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [batch, dismissModal, submitting]);

  const materializeFile = useCallback(async (item: SharedImportItem): Promise<File> => {
    const sharePlugin = getShareIntentPlugin();
    return readNativeFileAsFile({
      filePath: item.filePath,
      fileName: item.fileName,
      mimeType: item.mimeType,
      blob: item.blob,
      fallbackBase64:
        sharePlugin && item.filePath
          ? async () => {
              const res = await sharePlugin.readSharedFileBase64({ filePath: item.filePath! });
              return res?.base64 || null;
            }
          : undefined,
    });
  }, []);

  const ensureTargetSessionId = useCallback(async (): Promise<string> => {
    if (selectedSessionId) return selectedSessionId;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const created = await typedCall<SessionSummary>("/sessions", {
      method: "POST",
      body: JSON.stringify({
        courseName: customCourseName.trim() || "系统分享导入",
        title: `${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} 分享导入课堂`,
        deviceOrigin: "phone",
      }),
    });
    setSessions((prev) => [created, ...prev]);
    setSelectedSessionId(created.id);
    return created.id;
  }, [customCourseName, selectedSessionId]);

  const handleImport = async () => {
    if (!batch || submitting) return;
    setSubmitting(true);
    setErrorText(null);
    setProgressText("正在准备导入文件…");

    try {
      if (target === "courseware") {
        const eligible = items.filter((item) => item.kind === "ppt" || item.kind === "pdf");
        if (eligible.length === 0) {
          setErrorText("课件仓库目前支持 PPT / PPTX / PDF，图片或音频请选择「导入当前课堂」或「AI 助教」。");
          return;
        }
        let uploadedCount = 0;
        for (let i = 0; i < eligible.length; i += 1) {
          const item = eligible[i];
          setProgressText(`正在导入课件 (${i + 1}/${eligible.length})：${item.fileName}`);
          const file = await materializeFile(item);
          const form = new FormData();
          form.append("file", file);
          if (selectedCourseId) form.append("course_id", selectedCourseId);
          else if (customCourseName.trim()) form.append("course_name", customCourseName.trim());
          if (folderName.trim()) form.append("folder_name", folderName.trim());
          form.append("title", item.fileName.replace(/\.[^.]+$/, ""));
          await typedCallRaw("/courseware", { method: "POST", body: form });
          uploadedCount += 1;
        }
        await queryClient.invalidateQueries({ queryKey: queryKeys.courses() }).catch(() => null);
        const sharePlugin = getShareIntentPlugin();
        if (sharePlugin && batch.batchId) {
          await sharePlugin.clearPendingShare({ batchId: batch.batchId }).catch(() => null);
        }
        setDoneResult({
          message: `已成功将 ${uploadedCount} 份课件归档至「${folderName.trim() || "系统分享导入"}」。`,
          destinationHref: selectedCourseId
            ? `/courseware?courseId=${encodeURIComponent(selectedCourseId)}`
            : "/courseware",
          destinationLabel: "前往课件仓库",
        });
        return;
      }

      if (target === "classroom") {
        const sessionId = await ensureTargetSessionId();
        let importedCount = 0;
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          setProgressText(`正在导入课堂 (${i + 1}/${items.length})：${item.fileName}`);
          if (item.kind === "image") {
            const file = await materializeFile(item);
            const form = new FormData();
            form.append("image", file);
            form.append("source_type", "board");
            form.append("captured_at_ms", "0");
            await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/snapshot`, {
              method: "POST",
              body: form,
            });
            importedCount += 1;
          } else if (item.kind === "pdf") {
            const file = await materializeFile(item);
            const form = new FormData();
            form.append("file", file);
            await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/ppt-upload/async`, {
              method: "POST",
              body: form,
            });
            importedCount += 1;
          } else if (item.kind === "ppt") {
            const file = await materializeFile(item);
            const form = new FormData();
            form.append("file", file);
            form.append("session_id", sessionId);
            if (folderName.trim()) form.append("folder_name", folderName.trim());
            const created = await typedCallRaw<{ id: string }>("/courseware", {
              method: "POST",
              body: form,
            });
            void typedCall(`/courseware/${encodeURIComponent(created.data.id)}/analyze`, {
              method: "POST",
              body: JSON.stringify({ saveToNotes: true }),
            }).catch(() => null);
            importedCount += 1;
          } else if (item.kind === "audio") {
            const file = await materializeFile(item);
            let chunks: Array<{ blob: Blob; startMs: number; endMs: number }> = [];
            try {
              chunks = await decodeAudioToWavChunks(file, 25);
            } catch {
              chunks = [];
            }
            if (chunks.length > 0) {
              for (let c = 0; c < chunks.length; c += 1) {
                const form = new FormData();
                form.append("audio", chunks[c].blob, `shared-${c}.wav`);
                form.append("start_ms", String(chunks[c].startMs));
                form.append("end_ms", String(chunks[c].endMs));
                await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/audio-chunk`, {
                  method: "POST",
                  body: form,
                });
              }
            } else {
              // 仅在浏览器无法解码时回退整文件直传，不再截断成 15 秒
              const form = new FormData();
              form.append("audio", file, file.name);
              form.append("start_ms", "0");
              form.append("end_ms", "0");
              await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/audio-chunk`, {
                method: "POST",
                body: form,
              });
            }
            importedCount += 1;
          } else if (item.kind === "text" && item.text) {
            await typedCallRaw(`/sessions/${encodeURIComponent(sessionId)}/quick-note`, {
              method: "POST",
              body: JSON.stringify({
                title: item.fileName || "系统分享文本",
                text: item.text,
                atMs: 0,
              }),
            });
            importedCount += 1;
          }
        }
        if (importedCount === 0) {
          setErrorText("未发现可导入当前课堂的文件格式。");
          return;
        }
        await queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }).catch(() => null);
        const sharePlugin = getShareIntentPlugin();
        if (sharePlugin && batch.batchId) {
          await sharePlugin.clearPendingShare({ batchId: batch.batchId }).catch(() => null);
        }
        setDoneResult({
          message: `已成功将 ${importedCount} 项内容导入所选课堂。`,
          destinationHref: `/capture?sessionId=${encodeURIComponent(sessionId)}`,
          destinationLabel: "进入课堂查看",
        });
        return;
      }

      // 发给 AI 助教解析
      const uploadedAttachments: AttachmentUploadOut[] = [];
      const textParts: string[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === "text" && item.text) {
          textParts.push(item.text);
          continue;
        }
        setProgressText(`正在上传至 AI 助教 (${i + 1}/${items.length})：${item.fileName}`);
        const file = await materializeFile(item);
        const uploaded = await uploadAgentAttachment(file);
        uploadedAttachments.push(uploaded);
      }

      const defaultPrompt =
        textParts.length > 0
          ? textParts.join("\n\n")
          : uploadedAttachments.some((a) => a.mediaKind === "image")
            ? "请帮我解析刚分享过来的图片/板书内容，提炼核心要点并解答问题。"
            : "请帮我梳理刚分享过来的课件/资料的核心知识点与重点公式。";

      try {
        sessionStorage.setItem(
          accountStorageKey(PENDING_AGENT_SHARE_KEY),
          JSON.stringify({
            attachments: uploadedAttachments,
            prompt: defaultPrompt,
            createdAt: Date.now(),
          }),
        );
      } catch {
        /* ignore quota */
      }

      const sharePlugin = getShareIntentPlugin();
      if (sharePlugin && batch.batchId) {
        await sharePlugin.clearPendingShare({ batchId: batch.batchId }).catch(() => null);
      }
      setBatch(null);
      router.push("/agent");
    } catch (caught) {
      setErrorText(errorMessage(caught).message || "导入失败，请稍后重试。");
    } finally {
      setSubmitting(false);
      setProgressText(null);
    }
  };

  if (!batch) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="系统分享导入"
      data-testid="share-import-modal"
    >
      <div className="w-full max-w-[420px] overflow-hidden rounded-[24px] bg-white shadow-[0_20px_60px_rgba(15,23,42,0.24)] ring-1 ring-slate-200/90 dark:bg-slate-900 dark:ring-white/15">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Share2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[14.5px] font-semibold text-fg">收到系统分享内容</h2>
              <p className="text-[11px] text-fg-subtle">共 {items.length} 项 · 来自微信/QQ/浏览器</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void dismissModal()}
            aria-label="关闭分享导入窗口"
            data-testid="share-import-close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-fg-subtle transition hover:bg-slate-100 hover:text-fg dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75dvh] space-y-3.5 overflow-y-auto px-4 py-3.5">
          {/* 文件列表 */}
          <div className="space-y-1.5" data-testid="share-import-items">
            {items.map((item) => {
              const meta = kindMeta(item.kind);
              const Icon = meta.Icon;
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 dark:border-white/10 dark:bg-white/5"
                >
                  <Icon className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-fg">{item.fileName}</p>
                    <p className="text-[10.5px] text-fg-subtle">
                      {item.kind === "text" && item.text ? item.text.slice(0, 48) : formatBytes(item.sizeBytes)}
                    </p>
                  </div>
                  <span className={cn("shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium", meta.badge)}>
                    {meta.label}
                  </span>
                </div>
              );
            })}
          </div>

          {doneResult ? (
            <div
              className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              data-testid="share-import-success"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <p className="text-[12.5px] leading-relaxed">{doneResult.message}</p>
              </div>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void dismissModal()}
                  className="rounded-xl px-3 py-1.5 text-[12px] font-medium text-emerald-700 hover:bg-emerald-100/80"
                >
                  留在当前页
                </button>
                <button
                  type="button"
                  data-testid="share-import-goto"
                  onClick={() => {
                    const href = doneResult.destinationHref;
                    void dismissModal();
                    router.push(href);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-emerald-700"
                >
                  {doneResult.destinationLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 导入目标选择 */}
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100/90 p-1 dark:bg-white/5" data-testid="share-target-tabs">
                <button
                  type="button"
                  data-testid="share-target-courseware"
                  onClick={() => {
                    setTarget("courseware");
                    setErrorText(null);
                  }}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11.5px] font-medium transition",
                    target === "courseware"
                      ? "bg-white text-primary shadow-xs dark:bg-slate-800"
                      : "text-fg-subtle hover:text-fg",
                  )}
                >
                  <FolderKanban className="h-4 w-4" />
                  课件仓库
                </button>
                <button
                  type="button"
                  data-testid="share-target-classroom"
                  onClick={() => {
                    setTarget("classroom");
                    setErrorText(null);
                  }}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11.5px] font-medium transition",
                    target === "classroom"
                      ? "bg-white text-primary shadow-xs dark:bg-slate-800"
                      : "text-fg-subtle hover:text-fg",
                  )}
                >
                  <Mic className="h-4 w-4" />
                  当前课堂
                </button>
                <button
                  type="button"
                  data-testid="share-target-agent"
                  onClick={() => {
                    setTarget("agent");
                    setErrorText(null);
                  }}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11.5px] font-medium transition",
                    target === "agent"
                      ? "bg-white text-primary shadow-xs dark:bg-slate-800"
                      : "text-fg-subtle hover:text-fg",
                  )}
                >
                  <Bot className="h-4 w-4" />
                  AI 助教
                </button>
              </div>

              {/* 目标专属配置 */}
              {target === "courseware" ? (
                <div className="space-y-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                  {coursewareEligibleCount === 0 ? (
                    <p className="text-[11.5px] text-amber-700">
                      当前分享不含 PPT / PDF；图片或音频建议切到「当前课堂」或「AI 助教」。
                    </p>
                  ) : null}
                  <div className="relative">
                    <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">归属课程</label>
                    <button
                      type="button"
                      data-testid="share-courseware-course"
                      onClick={() => setCourseMenuOpen((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-[12.5px] text-fg transition hover:border-primary/50 dark:border-white/15 dark:bg-slate-800"
                    >
                      <span className="truncate">
                        {courses.find((c) => c.id === selectedCourseId)?.name || "自定义 / 暂不绑定课表课程"}
                      </span>
                      <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-fg-subtle transition-transform", courseMenuOpen && "rotate-180")} />
                    </button>
                    {courseMenuOpen ? (
                      <div className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto rounded-2xl bg-white p-1.5 shadow-[0_10px_28px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 dark:bg-slate-800 dark:ring-white/15">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCourseId("");
                            setCourseMenuOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px]",
                            !selectedCourseId ? "bg-primary/10 font-medium text-primary" : "text-fg hover:bg-slate-100/80 dark:hover:bg-white/10",
                          )}
                        >
                          <span>自定义 / 暂不绑定课表课程</span>
                          {!selectedCourseId ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                        </button>
                        {courses.map((course) => {
                          const active = course.id === selectedCourseId;
                          return (
                            <button
                              key={course.id}
                              type="button"
                              onClick={() => {
                                setSelectedCourseId(course.id);
                                setCourseMenuOpen(false);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px]",
                                active ? "bg-primary/10 font-medium text-primary" : "text-fg hover:bg-slate-100/80 dark:hover:bg-white/10",
                              )}
                            >
                              <span className="truncate">{course.name}</span>
                              {active ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  {!selectedCourseId ? (
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">自定义课程名（可选）</label>
                      <input
                        type="text"
                        value={customCourseName}
                        onChange={(e) => setCustomCourseName(e.target.value)}
                        placeholder="例如：高等数学 / 信号与系统"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] text-fg outline-none focus:border-primary dark:border-white/15 dark:bg-slate-800"
                      />
                    </div>
                  ) : null}
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">归档目录</label>
                    <input
                      type="text"
                      data-testid="share-courseware-folder"
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      placeholder="例如：系统分享导入"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] text-fg outline-none focus:border-primary dark:border-white/15 dark:bg-slate-800"
                    />
                  </div>
                </div>
              ) : null}

              {target === "classroom" ? (
                <div className="space-y-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <p className="text-[11.5px] leading-relaxed text-fg-subtle">
                    图片将作为板书照片解析入课，PDF/PPT 将作为随堂课件解析，音频将自动分段转写。
                  </p>
                  <div className="relative">
                    <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">目标课堂</label>
                    <button
                      type="button"
                      data-testid="share-classroom-session"
                      onClick={() => setSessionMenuOpen((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-[12.5px] text-fg transition hover:border-primary/50 dark:border-white/15 dark:bg-slate-800"
                    >
                      <span className="truncate">
                        {(() => {
                          const found = sessions.find((s) => s.id === selectedSessionId);
                          return found ? `${found.courseName} · ${found.title}` : "+ 自动新建今日课堂";
                        })()}
                      </span>
                      <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-fg-subtle transition-transform", sessionMenuOpen && "rotate-180")} />
                    </button>
                    {sessionMenuOpen ? (
                      <div className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto rounded-2xl bg-white p-1.5 shadow-[0_10px_28px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 dark:bg-slate-800 dark:ring-white/15">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSessionId("");
                            setSessionMenuOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px]",
                            !selectedSessionId ? "bg-primary/10 font-medium text-primary" : "text-fg hover:bg-slate-100/80 dark:hover:bg-white/10",
                          )}
                        >
                          <span>+ 自动新建今日课堂</span>
                          {!selectedSessionId ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                        </button>
                        {sessions.map((s) => {
                          const active = s.id === selectedSessionId;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setSelectedSessionId(s.id);
                                setSessionMenuOpen(false);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px]",
                                active ? "bg-primary/10 font-medium text-primary" : "text-fg hover:bg-slate-100/80 dark:hover:bg-white/10",
                              )}
                            >
                              <span className="truncate">{s.courseName} · {s.title}</span>
                              {active ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {target === "agent" ? (
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3 text-[12px] leading-relaxed text-fg-subtle dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-1.5 font-medium text-fg">
                    <BookOpen className="h-3.5 w-3.5 text-primary" />
                    一键带入通用 AI 助教
                  </div>
                  <p className="mt-1">
                    系统会将所选图片、PDF、PPT 或文本直接挂载到 AI 助教输入框，跳转后即可立即提问与深度解析。
                  </p>
                </div>
              ) : null}

              {errorText ? (
                <p
                  data-testid="share-import-error"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700"
                >
                  {errorText}
                </p>
              ) : null}

              {progressText ? (
                <div className="flex items-center gap-2 rounded-xl bg-primary/8 px-3 py-2 text-[12px] text-primary">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span className="truncate">{progressText}</span>
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void dismissModal()}
                  className="rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-fg-subtle transition hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  取消
                </button>
                <button
                  type="button"
                  data-testid="share-import-submit"
                  disabled={
                    submitting ||
                    (target === "courseware" && coursewareEligibleCount === 0) ||
                    (target === "classroom" && classroomEligibleCount === 0)
                  }
                  onClick={() => void handleImport()}
                  className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium disabled:opacity-45"
                >
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {target === "courseware"
                    ? "导入课件仓库"
                    : target === "classroom"
                      ? "导入当前课堂"
                      : "发给 AI 助教"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
