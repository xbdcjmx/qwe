"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  FileWarning,
  FolderKanban,
  GitBranch,
  Headphones,
  Image as ImageIcon,
  Languages,
  Layers,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { ConfidenceBadge } from "@/components/confidence-badge";
import { ErrorRouting } from "@/components/error-routing";
import { KatexMarkdown } from "@/components/katex-markdown";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { Skeleton } from "@/components/ui/skeleton";
import { SplitterHandle } from "@/components/ui/splitter-handle";
import type { StylusBackdropOption } from "@/components/stylus-canvas";

const AddToTopicModal = dynamic(
  () => import("@/components/add-to-topic-modal").then((mod) => mod.AddToTopicModal),
  { ssr: false },
);
const BilingualReader = dynamic(
  () => import("@/components/bilingual-reader").then((mod) => mod.BilingualReader),
  { ssr: false },
);
const CorrectionDrawer = dynamic(
  () => import("@/components/correction-drawer").then((mod) => mod.CorrectionDrawer),
  { ssr: false },
);
const ProofTreePanel = dynamic(
  () => import("@/components/proof-tree-panel").then((mod) => mod.ProofTreePanel),
  {
    ssr: false,
    loading: () => (
      <div className="liquid-glass-card space-y-2.5 p-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-32 w-full rounded-2xl" />
      </div>
    ),
  },
);
const StylusCanvas = dynamic(
  () => import("@/components/stylus-canvas").then((mod) => mod.StylusCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="liquid-glass-card space-y-2.5 p-4">
        <Skeleton className="h-8 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    ),
  },
);
import { ApiError, askRegionQuestion, errorMessage, mediaUrl, toApiError, typedCall } from "@/lib/api";
import { useEventStream } from "@/lib/sse";
import { readSessionDetailCache, writeSessionDetailCache } from "@/lib/session-cache";
import { useSyncStore } from "@/lib/sync-store";
import { getAuthSession } from "@/lib/auth-session";
import type {
  AlignmentReport,
  AudioSegment,
  ClassEventExtractOut,
  ClassEventOut,
  EvidenceLink,
  NormalizedBbox,
  NoteBlock,
  RegionAskOut,
  SessionDetail,
} from "@/lib/types";
import { cn, formatClock, formatDateTime, percent } from "@/lib/utils";

type Filter = "all" | "review" | "verified";

interface Located {
  kind: "audio" | "slide";
  ms?: number;
  page?: number;
  member: string;
}

/** 处理证据链label。 */
function evidenceLabel(link: EvidenceLink): string {
  if (link.pptPageNum) return `课件第 ${link.pptPageNum} 页`;
  if (link.audioStartMs !== null && link.audioStartMs !== undefined) {
    return formatClock(link.audioStartMs);
  }
  return "图像";
}

/** UI 组件：渲染课堂实录学习工作台界面与交互。 */
export function SessionWorkspace({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [extractingEvents, setExtractingEvents] = useState(false);
  const [generatingCards, setGeneratingCards] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "session" }
    | { kind: "segment"; segment: AudioSegment }
    | { kind: "note"; block: NoteBlock }
    | null
  >(null);
  const [classEvents, setClassEvents] = useState<ClassEventOut[]>([]);
  const [summaryPath, setSummaryPath] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [activeSnapshotId, setActiveSnapshotId] = useState("");
  const [snapshotTab, setSnapshotTab] = useState<"board" | "ppt">("board");
  const [drawerBlockId, setDrawerBlockId] = useState<string | null>(null);
  const [annotatingBlockId, setAnnotatingBlockId] = useState<string | null>(null);
  const [annotatingSnapshotId, setAnnotatingSnapshotId] = useState<string | null>(null);
  const [annotationSyncTick, setAnnotationSyncTick] = useState(0);
  const [bilingualOpen, setBilingualOpen] = useState(false);
  const [proofTreeOpen, setProofTreeOpen] = useState(false);
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [located, setLocated] = useState<Located | null>(null);
  const [missingEvidence, setMissingEvidence] = useState<string | null>(null);
  const [offlineCachedAt, setOfflineCachedAt] = useState<number | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioLabel, setAudioLabel] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentSegmentRef = useRef<AudioSegment | null>(null);
  const initializedRef = useRef(false);
  const loadControllerRef = useRef<AbortController | null>(null);
  const refreshControllerRef = useRef<AbortController | null>(null);
  const detailGenerationRef = useRef(0);
  const firstPublishRef = useRef(false);
  const searchParams = useSearchParams();
  const searchKey = searchParams.toString();
  const [splitPercent, setSplitPercent] = useState(52);

  // 平板/手机圈选提问
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  const [regionQuestion, setRegionQuestion] = useState("");
  const [selectedBox, setSelectedBox] = useState<NormalizedBbox | null>(null);
  const [regionResult, setRegionResult] = useState<RegionAskOut | null>(null);
  const [regionAsking, setRegionAsking] = useState(false);
  const [regionError, setRegionError] = useState<string | null>(null);
  const regionImgWrapRef = useRef<HTMLDivElement | null>(null);
  const regionDragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!evidenceOpen) return;
    const dialogId = "session-evidence-pane";
    const closeEvidence = () => setEvidenceOpen(false);
    pushDialog(dialogId, closeEvidence, { inertAppRoot: false });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeEvidence();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [evidenceOpen]);

  /** 记录板书/PPT 画面框选提问的起始触摸或鼠标坐标。 */
  function handleRegionPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const el = regionImgWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    regionDragStartRef.current = { x: nx, y: ny };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setSelectedBox({ x: nx, y: ny, width: 0.02, height: 0.02, label: "圈选公式" });
  }

  /** 根据拖动轨迹实时更新画面框选区域的矩形范围。 */
  function handleRegionPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const start = regionDragStartRef.current;
    const el = regionImgWrapRef.current;
    if (!start || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const x = Math.min(start.x, nx);
    const y = Math.min(start.y, ny);
    const width = Math.max(0.04, Math.abs(nx - start.x));
    const height = Math.max(0.04, Math.abs(ny - start.y));
    setSelectedBox({
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      width: Number(Math.min(1 - x, width).toFixed(4)),
      height: Number(Math.min(1 - y, height).toFixed(4)),
      label: "圈选公式",
    });
  }

  /** 结束框选拖拽并锁定有效裁剪区域供用户发起局部提问。 */
  function handleRegionPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    regionDragStartRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  /** 将框选裁剪后的板书或课件局部截图连同问题提交给 AI 解答。 */
  async function handleRegionAsk() {
    if (!activeSnapshot || !sessionId) return;
    setRegionAsking(true);
    setRegionError(null);
    try {
      const box: NormalizedBbox = selectedBox || {
        x: 0.05,
        y: 0.1,
        width: 0.9,
        height: 0.4,
        label: "公式选区",
      };
      const res = await askRegionQuestion(sessionId, {
        snapshotId: activeSnapshot.id,
        bbox: box,
        question: regionQuestion.trim() || "请结合前后录音与板书，详细推导并解释此公式的物理/数学含义",
        saveAsNote: true,
      });
      setRegionResult(res);
      void refreshNotes();
    } catch (caught) {
      setRegionError(
        errorMessage(caught).message || "圈选提问解析失败，请检查 AI 模型设置后重试",
      );
    } finally {
      setRegionAsking(false);
    }
  }

  const connect = useSyncStore((state) => state.connect);
  const disconnect = useSyncStore((state) => state.disconnect);
  const publishState = useSyncStore((state) => state.publishState);
  const subscribe = useSyncStore((state) => state.subscribe);
  const lastMessage = useSyncStore((state) => state.lastMessage);
  const syncLatencyLocalMs = useSyncStore((state) => state.syncLatencyLocalMs);

  const summaryStream = useEventStream(summaryPath, {}, {});

  const stylusBackdropOptions = useMemo<StylusBackdropOption[]>(() => {
    const list = detail?.snapshots ?? [];
    return list.map((snap, idx) => ({
      id: snap.id,
      imageUrl: mediaUrl(snap.imageUrl),
      label:
        snap.sourceType === "ppt" && snap.pptPageNum
          ? `PPT 第 ${snap.pptPageNum} 页`
          : `板书 #${idx + 1} (${formatClock(snap.capturedAtMs)})`,
    }));
  }, [detail?.snapshots]);

  useEffect(() => {
    if (lastMessage?.type === "annotation_updated" && lastMessage.sessionId === sessionId) {
      setAnnotationSyncTick((v) => v + 1);
    }
  }, [lastMessage, sessionId]);

  const load = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const generation = ++detailGenerationRef.current;
    try {
      const data = await typedCall<SessionDetail>(`/sessions/${sessionId}/detail`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || generation !== detailGenerationRef.current) return;
      setDetail(data);
      setError(null);
      setOfflineCachedAt(null);
      void writeSessionDetailCache(data);
      setActiveSnapshotId((previous) => {
        if (previous && data.snapshots.some((item) => item.id === previous)) return previous;
        if (initializedRef.current) return previous;
        const firstBoard = data.snapshots.find((item) => item.sourceType !== "ppt");
        return (firstBoard || data.snapshots[0])?.id || "";
      });
      if (!initializedRef.current) {
        initializedRef.current = true;
        setSnapshotTab(data.snapshots.some((item) => item.sourceType !== "ppt") ? "board" : "ppt");
      }
      if (!firstPublishRef.current) {
        firstPublishRef.current = true;
        publishState(sessionId, 0, "tablet");
      }
      typedCall<ClassEventOut[]>(`/sessions/${sessionId}/events`, {
        signal: controller.signal,
      })
        .then((evs) => setClassEvents(evs ?? []))
        .catch(() => {});
    } catch (caught) {
      if (controller.signal.aborted || generation !== detailGenerationRef.current) return;
      const apiError = toApiError(caught);
      if (apiError.category === "network") {
        const cached = await readSessionDetailCache(sessionId);
        if (
          cached &&
          !controller.signal.aborted &&
          generation === detailGenerationRef.current
        ) {
          setDetail(cached.detail);
          setOfflineCachedAt(cached.updatedAt);
          setError(null);
          return;
        }
      }
      setError(apiError);
    } finally {
      if (!controller.signal.aborted && generation === detailGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [publishState, sessionId]);

  useEffect(() => {
    try {
      const stored = Number(window.localStorage.getItem("scholarpulse:split:session"));
      if (Number.isFinite(stored) && stored >= 30 && stored <= 70) setSplitPercent(stored);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const changeSplit = useCallback((next: number) => {
    setSplitPercent(next);
    try {
      window.localStorage.setItem("scholarpulse:split:session", String(next));
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    detailGenerationRef.current += 1;
    loadControllerRef.current?.abort();
    refreshControllerRef.current?.abort();
    initializedRef.current = false;
    firstPublishRef.current = false;
    setDetail(null);
    setActiveSnapshotId("");
    setSnapshotTab("board");
    setLoading(true);
    setFilter("all");
    setActiveBlockId(null);
    setDrawerBlockId(null);
    setAnnotatingBlockId(null);
    setLocated(null);
    setMissingEvidence(null);
    setSummaryPath(null);
    setNotice(null);
    setError(null);
    setOfflineCachedAt(null);
    setEvidenceOpen(false);
    setAudioLabel(null);
    setAudioTime(0);
    setAudioDuration(0);
    setPlaying(false);
    currentSegmentRef.current = null;
    appliedLocationRef.current = "";
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    return () => loadControllerRef.current?.abort();
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const accountId = getAuthSession()?.account?.id;
    if (!accountId) return;
    connect(accountId, "tablet");
    return () => disconnect();
  }, [connect, disconnect]);

  /** 事件驱动局部刷新：按实体身份更新，迟到响应只能进入原课堂。 */
  const refreshNotes = useCallback(async () => {
    refreshControllerRef.current?.abort();
    const controller = new AbortController();
    refreshControllerRef.current = controller;
    const generation = detailGenerationRef.current;
    try {
      const data = await typedCall<SessionDetail>(`/sessions/${sessionId}/detail`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || generation !== detailGenerationRef.current) return;
      setDetail((previous) => {
        if (!previous) return data;
        return {
          ...previous,
          // 服务端列表即权威顺序；不把新增项追加到旧列表末尾。
          noteBlocks: data.noteBlocks,
          doubtMarkers: data.doubtMarkers,
          audioSegments: data.audioSegments,
          snapshots: data.snapshots,
        };
      });
    } catch {
      /* 局部刷新失败保留当前内容 */
    }
  }, [sessionId]);

  const queuedRefreshRef = useRef<number | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (queuedRefreshRef.current !== null) return;
    queuedRefreshRef.current = window.setTimeout(() => {
      queuedRefreshRef.current = null;
      void refreshNotes();
    }, 180);
  }, [refreshNotes]);

  useEffect(() => {
    return () => {
      if (queuedRefreshRef.current !== null) {
        window.clearTimeout(queuedRefreshRef.current);
        queuedRefreshRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const inScope = (message: Record<string, unknown>) => message.sessionId === sessionId;
    const offSynced = subscribe("note_synced", (message) => {
      if (!inScope(message)) return;
      scheduleRefresh();
    });
    const offUpdated = subscribe("notes_updated", (message) => {
      if (!inScope(message)) return;
      scheduleRefresh();
    });
    const offProgress = subscribe("job_progress", (message) => {
      if (!inScope(message)) return;
      scheduleRefresh();
    });
    return () => {
      offSynced();
      offUpdated();
      offProgress();
    };
  }, [scheduleRefresh, sessionId, subscribe]);

  const blocks = detail?.noteBlocks ?? [];
  const filteredBlocks = useMemo(() => {
    if (filter === "review") return blocks.filter((block) => block.needsReview && !block.userVerified);
    if (filter === "verified") return blocks.filter((block) => block.userVerified);
    return blocks;
  }, [blocks, filter]);

  const boardSnapshots = useMemo(
    () => (detail?.snapshots ?? []).filter((item) => item.sourceType !== "ppt"),
    [detail],
  );
  const pptSnapshots = useMemo(
    () => (detail?.snapshots ?? []).filter((item) => item.sourceType === "ppt"),
    [detail],
  );
  const visibleSnapshots = snapshotTab === "ppt" ? pptSnapshots : boardSnapshots;
  const activeSnapshot = visibleSnapshots.find((item) => item.id === activeSnapshotId) || visibleSnapshots[0];

  const activeBlock = blocks.find((block) => block.id === activeBlockId);
  const highlightLink = activeBlock?.evidence.find(
    (link) => link.visualSnapshotId && link.visualSnapshotId === activeSnapshot?.id,
  );
  const highlightBoxes =
    highlightLink?.bbox && highlightLink.bbox.length > 0
      ? highlightLink.bbox
      : activeSnapshot?.boundingBoxes ?? [];

  const drawerBlock = blocks.find((block) => block.id === drawerBlockId) || null;

  const reviewCount = blocks.filter((block) => block.needsReview && !block.userVerified).length;
  const verifiedCount = blocks.filter((block) => block.userVerified).length;
  const coverage = blocks.length
    ? blocks.filter((block) => block.evidence.length > 0).length / blocks.length
    : 0;

  const switchTab = (tab: "board" | "ppt") => {
    setSnapshotTab(tab);
    const list = tab === "ppt" ? pptSnapshots : boardSnapshots;
    if (!list.some((item) => item.id === activeSnapshotId)) {
      setActiveSnapshotId(list[0]?.id || "");
    }
  };

  const focusSlide = (page: number): boolean => {
    const snapshot = (detail?.snapshots ?? []).find(
      (item) => item.sourceType === "ppt" && item.pptPageNum === page,
    );
    if (!snapshot) {
      setMissingEvidence(`课件第 ${page} 页`);
      setLocated(null);
      return false;
    }
    setMissingEvidence(null);
    setSnapshotTab("ppt");
    setActiveSnapshotId(snapshot.id);
    setLocated({ kind: "slide", page, member: `课件第 ${page} 页` });
    return true;
  };

  const locateTimeAnchor = (ms: number): boolean => {
    const segment =
      detail?.audioSegments.find((item) => ms >= item.startMs && ms <= item.endMs) ??
      detail?.audioSegments[0];
    if (!segment) {
      setLocated({ kind: "audio", ms, member: formatClock(ms) });
      setNotice(`${formatClock(ms)} 时间锚点，无音频文件。`);
      return true;
    }
    const offset = Math.max(0, (ms - segment.startMs) / 1000);
    setAudioTime(offset);
    setLocated({ kind: "audio", ms, member: formatClock(ms) });
    if (!segment.audioUrl) {
      setNotice(`${formatClock(ms)} 时间锚点，无音频文件。`);
      return true;
    }
    const audio = audioRef.current;
    if (!audio) return true;
    currentSegmentRef.current = segment;
    const source = mediaUrl(segment.audioUrl);
    if (audio.getAttribute("src") !== source) {
      audio.src = source;
      audio.load();
      audio.addEventListener(
        "loadedmetadata",
        () => {
          audio.currentTime = offset;
        },
        { once: true },
      );
    } else {
      audio.currentTime = offset;
    }
    return true;
  };

  const playEvidence = (block: NoteBlock, link: EvidenceLink) => {
    setEvidenceOpen(true);
    setActiveBlockId(block.id);
    setNotice(null);
    setMissingEvidence(null);

    let positioned = false;

    if (link.pptPageNum) {
      positioned = focusSlide(link.pptPageNum) || positioned;
    }
    if (link.visualSnapshotId) {
      const snapshot = detail?.snapshots.find((item) => item.id === link.visualSnapshotId);
      setSnapshotTab(snapshot?.sourceType === "ppt" ? "ppt" : "board");
      setActiveSnapshotId(link.visualSnapshotId);
      positioned = true;
    }

    if (!link.audioSegmentId) {
      if (link.audioStartMs !== null && link.audioStartMs !== undefined) {
        positioned = locateTimeAnchor(link.audioStartMs) || positioned;
      }
      if (!positioned) {
        setMissingEvidence("证据缺失");
        setLocated(null);
        return;
      }
      if (!link.pptPageNum) {
        setNotice("该证据为时间/图像锚点，已在左侧高亮对应区域。");
      }
      return;
    }

    const segment = detail?.audioSegments.find((item) => item.id === link.audioSegmentId);
    if (!segment) {
      setMissingEvidence("证据缺失");
      return;
    }
    if (!segment.audioUrl) {
      setLocated({
        kind: "audio",
        ms: link.audioStartMs ?? segment.startMs,
        member: formatClock(link.audioStartMs ?? segment.startMs),
      });
      setNotice("该证据没有可播放的音频文件（仅保留时间锚点）。");
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    currentSegmentRef.current = segment;
    audio.pause();
    audio.src = mediaUrl(segment.audioUrl);
    audio.load();
    const offset = Math.max(
      0,
      ((link.audioStartMs ?? segment.startMs) - segment.startMs) / 1000,
    );
    setAudioLabel(`${formatClock(segment.startMs)} · ${block.blockType}`);
    setAudioTime(offset);
    const seekAndPlay = () => {
      audio.currentTime = offset;
      void audio.play().then(() => setPlaying(true)).catch(() => {
        setNotice("音频播放失败：请确认真实音频文件存在，或检查浏览器自动播放权限。");
      });
    };
    audio.addEventListener("loadedmetadata", seekAndPlay, { once: true });
    if (audio.readyState >= 1) seekAndPlay();
    setLocated({
      kind: "audio",
      ms: link.audioStartMs ?? segment.startMs,
      member: formatClock(link.audioStartMs ?? segment.startMs),
    });
  };

  const replay = (deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration || audioDuration || 0, audio.currentTime + deltaSeconds));
    setAudioTime(audio.currentTime);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().then(() => setPlaying(true)).catch(() => setNotice("无法播放音频。"));
    } else {
      audio.pause();
    }
  };

  const compile = async () => {
    setCompiling(true);
    setError(null);
    setNotice(null);
    try {
      const report = await typedCall<AlignmentReport>(`/sessions/${sessionId}/compile`, {
        method: "POST",
      });
      setNotice(
        `对齐完成：${report.noteBlocksCreated} 条笔记，${report.evidenceLinksCreated} 条证据，${report.needsReviewCount} 条待复核（${report.model}）。`,
      );
      await load();
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setCompiling(false);
    }
  };

  const extractClassroomEvents = async () => {
    setExtractingEvents(true);
    setError(null);
    setNotice(null);
    try {
      const res = await typedCall<ClassEventExtractOut>(
        `/sessions/${sessionId}/classroom-extract`,
        { method: "POST" },
      );
      setClassEvents(res.events ?? []);
      setNotice(`已提取 ${res.createdCount} 条课堂作业与重点事件`);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setExtractingEvents(false);
    }
  };

  const generateFlashcardsFromSession = async () => {
    setGeneratingCards(true);
    setError(null);
    setNotice(null);
    try {
      const cards = await typedCall<Array<{ id: string }>>(
        `/sessions/${encodeURIComponent(sessionId)}/flashcards/generate`,
        { method: "POST", body: JSON.stringify({ maxCards: 8 }) },
      );
      setNotice(`已从当前课堂提炼 ${cards.length} 张闪卡，并已归档至「闪卡仓库」。`);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setGeneratingCards(false);
    }
  };

  const confirmDeleteAction = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === "session") {
      await typedCall(`/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
      router.replace("/notes");
      return;
    }
    if (deleteTarget.kind === "segment") {
      const segId = deleteTarget.segment.id;
      await typedCall(
        `/sessions/${encodeURIComponent(sessionId)}/audio-segments/${encodeURIComponent(segId)}`,
        { method: "DELETE" },
      );
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              audioSegments: prev.audioSegments.filter((s) => s.id !== segId),
              session: {
                ...prev.session,
                audioSegmentCount: Math.max(0, prev.session.audioSegmentCount - 1),
              },
            }
          : prev,
      );
      setNotice("已删除该段录音。");
      return;
    }
    if (deleteTarget.kind === "note") {
      const bid = deleteTarget.block.id;
      await typedCall(`/notes/${encodeURIComponent(bid)}`, { method: "DELETE" });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              noteBlocks: prev.noteBlocks.filter((b) => b.id !== bid),
              session: {
                ...prev.session,
                noteBlockCount: Math.max(0, prev.session.noteBlockCount - 1),
              },
            }
          : prev,
      );
      setNotice("已删除该条笔记。");
    }
  };

  const handleSaved = (
    updated: NoteBlock,
    meta: { reembedded: boolean; edges: number; warnings: string[] },
  ) => {
    setDetail((previous) =>
      previous
        ? {
            ...previous,
            noteBlocks: previous.noteBlocks.map((block) => (block.id === updated.id ? updated : block)),
          }
        : previous,
    );
    setDrawerBlockId(null);
    setNotice(
      meta.reembedded
        ? `修正已保存，向量索引已重建，知识边新增 ${meta.edges} 条。`
        : `修正已保存；向量索引未更新。${meta.warnings[0] ?? ""}`,
    );
  };

  const handleAccepted = (updated: NoteBlock) => {
    setDetail((previous) =>
      previous
        ? {
            ...previous,
            noteBlocks: previous.noteBlocks.map((block) => (block.id === updated.id ? updated : block)),
          }
        : previous,
    );
    setNotice("已标记为已核对（正文未改动）。");
  };

  /** 从工作台 `[E#]` 跳转时用 URL 参数定位（?noteId / ?t=ms / ?ppt=page）。 */
  const appliedLocationRef = useRef("");
  const locationKey = `${sessionId}|${searchKey}`;
  useEffect(() => {
    if (!detail) return;
    if (appliedLocationRef.current === locationKey) return;
    appliedLocationRef.current = locationKey;
    const params = new URLSearchParams(searchKey);
    const noteId = params.get("noteId");
    const rawPage = params.get("ppt");
    const rawTime = params.get("t");
    const page = rawPage ? Number(rawPage) : NaN;
    const time = rawTime !== null ? Number(rawTime) : NaN;
    if (noteId && detail.noteBlocks.some((block) => block.id === noteId)) {
      setActiveBlockId(noteId);
      setMissingEvidence(null);
      let frames = 0;
      let frame = 0;
      const reduceMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const scrollToNote = () => {
        const target = document.querySelector(`[data-block-id="${CSS.escape(noteId)}"]`);
        if (target) {
          target.scrollIntoView({
            behavior: reduceMotion ? "auto" : "smooth",
            block: "center",
          });
          return;
        }
        frames += 1;
        // 等待笔记真正挂载，而不是用固定 80ms 赌布局；最多约 1.5 秒。
        if (frames < 90) frame = window.requestAnimationFrame(scrollToNote);
        else setMissingEvidence(`笔记 ${noteId}`);
      };
      frame = window.requestAnimationFrame(scrollToNote);
      return () => window.cancelAnimationFrame(frame);
    }
    if (Number.isFinite(page) && page > 0) {
      focusSlide(page);
    } else if (Number.isFinite(time) && time >= 0) {
      locateTimeAnchor(time);
    }
  }, [detail, locationKey, searchKey]);

  return (
    <AppShell
      active="notes"
      title={detail?.session.title || "课堂审阅"}
      subtitle={
        detail
          ? `${detail.session.courseName} · ${detail.session.audioSegmentCount} 段音频 · ${detail.session.visualSnapshotCount} 张图像`
          : "加载课堂证据链…"
      }
      mobileBack={{ href: "/notes", label: "笔记" }}
      hideMobileNav
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="open-evidence"
            onClick={() => setEvidenceOpen(true)}
            className="btn-ghost lg:hidden"
          >
            <Headphones className="h-4 w-4" />
            证据
          </button>
          <Link href={`/capture?sessionId=${sessionId}`} className="btn-ghost hidden sm:inline-flex">
            继续记录
          </Link>
          <Link href={`/workspace?sessionId=${sessionId}`} className="btn-ghost">
            问答与图谱
          </Link>
          <button
            type="button"
            onClick={() => void generateFlashcardsFromSession()}
            disabled={generatingCards}
            className="btn-ghost inline-flex items-center gap-1.5"
          >
            <Layers className={cn("h-4 w-4 text-teal-600", generatingCards && "animate-spin")} />
            {generatingCards ? "生成中…" : "生成闪卡"}
          </button>
          <button
            type="button"
            onClick={() => void extractClassroomEvents()}
            disabled={extractingEvents}
            className="btn-ghost inline-flex items-center gap-1.5"
          >
            <Sparkles className={cn("h-4 w-4 text-primary", extractingEvents && "animate-spin")} />
            {extractingEvents ? "提取中…" : "提取互动与作业"}
          </button>
          <button type="button" onClick={() => void compile()} disabled={compiling} className="btn-primary">
            <FileCheck className={cn("h-4 w-4", compiling && "animate-pulse")} />
            {compiling ? "整理中…" : "智能整理笔记"}
          </button>
          <button
            type="button"
            data-testid="session-add-topic-btn"
            onClick={() => setTopicModalOpen(true)}
            className="btn-ghost !px-2.5 text-fg-subtle hover:text-primary"
            title="加入跨课程专题/项目"
          >
            <FolderKanban className="h-4 w-4 text-violet-600" />
            <span className="hidden sm:inline">专题</span>
          </button>
          <button
            type="button"
            data-testid="session-delete-btn"
            aria-label="删除本节课堂"
            onClick={() => setDeleteTarget({ kind: "session" })}
            className="btn-ghost !px-2.5 text-fg-subtle hover:text-danger"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      }
    >
      <ErrorRouting error={error} onRetry={() => void load()} />
      {notice ? (
        <div
          className="mb-4 rounded-lg border border-success-border bg-success-soft px-4 py-2.5 text-[12px] text-success"
          data-testid="review-notice"
        >
          {notice}
        </div>
      ) : null}

      {offlineCachedAt ? (
        <div
          className="mb-4 rounded-lg border border-warning-border bg-warning-soft px-4 py-2.5 text-[12px] text-warning"
          data-testid="offline-cache-banner"
        >
          离线缓存 · 更新于 {formatDateTime(new Date(offlineCachedAt).toISOString())}
          ：当前展示已缓存内容，新增与修改需恢复网络。
        </div>
      ) : null}

      {located ? (
        <div
          className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-md border border-primary/20 bg-primary/10 px-3 py-1 font-mono text-[11px] text-primary"
          data-testid="location-notice"
          data-location-kind={located.kind}
          data-location-member={located.member}
        >
          <Headphones className="h-3 w-3" />
          已定位：{located.member}
          <span className="text-[10px] opacity-70">
            本地测量 {syncLatencyLocalMs !== null ? `${syncLatencyLocalMs}ms` : "—"}
          </span>
        </div>
      ) : null}

      {missingEvidence ? (
        <p
          className="mb-4 inline-flex items-center gap-1 rounded-md border border-danger/25 bg-danger/10 px-3 py-1 font-mono text-[11px] text-danger"
          data-testid="evidence-missing"
        >
          <AlertTriangle className="h-3 w-3" />
          {missingEvidence}
        </p>
      ) : null}

      {loading ? (
        <div className="card p-10 text-center text-[12px] text-fg-subtle">正在加载课堂证据链…</div>
      ) : !detail ? (
        <section className="card p-8 text-center" data-testid="review-load-error">
          <AlertTriangle className="mx-auto h-7 w-7 text-danger" />
          <h3 className="mt-3 font-serif text-lg font-semibold">无法加载课堂详情</h3>
          <p className="mx-auto mt-2 max-w-md break-words text-[12px] leading-6 text-fg-muted">
            {error?.view.detail ?? "会话不存在，或后端暂不可用。"}
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button type="button" onClick={() => void load()} className="btn-ghost">
              <RefreshCw className="h-4 w-4" />
              重试
            </button>
            <Link href="/capture" className="btn-primary">
              返回采集
            </Link>
          </div>
        </section>
      ) : (
        <div
          className="split-layout grid gap-6"
          style={{ ["--split-left" as string]: `${splitPercent}%` }}
        >
          <div
            className={cn(
              "min-w-0 space-y-5",
              evidenceOpen
                ? "fixed inset-0 z-[80] overflow-y-auto overscroll-contain bg-canvas p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:static lg:z-auto lg:overflow-visible lg:bg-transparent lg:p-0"
                : "hidden lg:block",
            )}
            data-testid="review-left-pane"
          >
            <div className="flex items-center justify-between gap-2 lg:hidden">
              <button
                type="button"
                data-testid="close-evidence"
                onClick={() => setEvidenceOpen(false)}
                className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                <span>返回笔记</span>
              </button>
              <span className="caption truncate">证据与时间轴</span>
            </div>
            <section className="card min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] font-medium text-fg-subtle">音频证据</p>
                  <h2 className="mt-1 font-serif text-[17px] font-medium text-fg">音频与时间轴</h2>
                </div>
                <span className="max-w-[50%] truncate font-mono text-[10px] text-fg-subtle">
                  {audioLabel || "选择证据开始回听"}
                </span>
              </div>
              <audio
                ref={audioRef}
                data-testid="review-audio"
                className="hidden"
                onTimeUpdate={() => {
                  const audio = audioRef.current;
                  if (!audio) return;
                  setAudioTime(audio.currentTime);
                  const globalMs =
                    (currentSegmentRef.current?.startMs ?? 0) + Math.round(audio.currentTime * 1000);
                  publishState(sessionId, globalMs, "tablet");
                }}
                onLoadedMetadata={() => setAudioDuration(audioRef.current?.duration || 0)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onError={() =>
                  setNotice("音频加载失败：该证据可能没有真实音频文件。")
                }
              />
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-on transition-colors duration-150 hover:bg-primary-hover shadow-xs"
                  aria-label={playing ? "暂停" : "播放"}
                >
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(audioDuration, 0.1)}
                  step={0.1}
                  value={Math.min(audioTime, Math.max(audioDuration, 0.1))}
                  onChange={(event) => {
                    const audio = audioRef.current;
                    const value = Number(event.target.value);
                    if (audio) audio.currentTime = value;
                    setAudioTime(value);
                    publishState(
                      sessionId,
                      (currentSegmentRef.current?.startMs ?? 0) + Math.round(value * 1000),
                      "tablet",
                    );
                  }}
                  className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-stroke accent-primary"
                />
                <span className="font-mono text-[11px] tabular-nums text-fg-subtle">
                  {formatClock(audioTime * 1000)} / {formatClock(audioDuration * 1000)}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => replay(-5)} className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px] font-mono">
                  <ChevronLeft className="h-3.5 w-3.5" /> -5秒
                </button>
                <button type="button" onClick={() => replay(5)} className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px] font-mono">
                  <ChevronRight className="h-3.5 w-3.5" /> +5秒
                </button>
                <span className="inline-flex items-center gap-1 rounded-md border border-stroke bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-fg-subtle">
                  <Headphones className="h-3 w-3" />
                  点击任意证据标签可定位回听
                </span>
              </div>
              <div className="mt-4 max-h-44 space-y-2 overflow-y-auto pr-1">
                {(detail.audioSegments ?? []).length === 0 ? (
                  <p className="rounded-lg border border-dashed border-stroke px-3 py-4 text-center text-[11px] text-fg-subtle">
                    暂无音频分片
                  </p>
                ) : (
                  detail.audioSegments.map((segment) => (
                    <div
                      key={segment.id}
                      className="rounded-lg border border-stroke bg-surface px-3 py-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                        <span className="font-mono tabular-nums">
                          {formatClock(segment.startMs)} → {formatClock(segment.endMs)}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className={segment.confidence < 0.82 ? "font-mono text-danger" : "font-mono text-success"}>
                            置信度 {percent(segment.confidence)}
                          </span>
                          <button
                            type="button"
                            data-testid="session-segment-delete"
                            aria-label="删除录音分片"
                            onClick={() => setDeleteTarget({ kind: "segment", segment })}
                            className="rounded p-1 text-fg-subtle hover:bg-rose-50 hover:text-danger"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <p className="mt-1 break-words text-[12px] leading-relaxed text-fg">
                        {segment.transcript || "（空转写）"}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="card min-w-0 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] font-medium text-fg-subtle">视觉板书</p>
                  <h2 className="mt-1 font-serif text-[17px] font-medium text-fg">板书与课件</h2>
                </div>
                <div className="flex rounded-lg border border-stroke bg-surface-muted/50 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => switchTab("board")}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-mono transition-colors",
                      snapshotTab === "board" ? "bg-surface font-medium text-fg shadow-xs" : "text-fg-subtle hover:text-fg",
                    )}
                  >
                    板书 {boardSnapshots.length}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchTab("ppt")}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-mono transition-colors",
                      snapshotTab === "ppt" ? "bg-surface font-medium text-fg shadow-xs" : "text-fg-subtle hover:text-fg",
                    )}
                  >
                    课件 {pptSnapshots.length}
                  </button>
                </div>
              </div>

              {activeSnapshot ? (
                <div className="mt-4 min-w-0">
                  <div className="relative overflow-hidden rounded-xl border border-stroke bg-surface-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={mediaUrl(activeSnapshot.imageUrl)}
                      alt={snapshotTab === "ppt" ? "幻灯片" : "板书"}
                      className="max-h-[360px] w-full object-contain"
                    />
                    {highlightBoxes.map((box, index) => (
                      <div
                        key={`${box.label}-${index}`}
                        className="pointer-events-none absolute border-2 border-primary bg-primary/10 transition"
                        style={{
                          left: `${box.x * 100}%`,
                          top: `${box.y * 100}%`,
                          width: `${box.width * 100}%`,
                          height: `${box.height * 100}%`,
                        }}
                      >
                        <span className="absolute -top-4 left-0 rounded bg-primary px-1 text-[9px] text-primary-on">
                          {box.label}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <p className="font-mono text-[10px] text-fg-subtle" data-testid="active-slide">
                      {activeSnapshot.sourceType === "ppt" && activeSnapshot.pptPageNum
                        ? `课件第 ${activeSnapshot.pptPageNum} 页`
                        : `拍摄于 ${formatClock(activeSnapshot.capturedAtMs)}`}{" "}
                      · 置信度 {percent(activeSnapshot.confidence)}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="annotate-snapshot-btn"
                        onClick={() =>
                          setAnnotatingSnapshotId((prev) =>
                            prev === activeSnapshot.id ? null : activeSnapshot.id,
                          )
                        }
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition",
                          annotatingSnapshotId === activeSnapshot.id
                            ? "bg-primary text-primary-on"
                            : "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20",
                        )}
                      >
                        <Pencil className="h-3 w-3" />
                        {annotatingSnapshotId === activeSnapshot.id ? "收起批注" : "图上批注"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const firstBox = (activeSnapshot.boundingBoxes?.[0] as unknown as NormalizedBbox) || {
                            x: 0.05,
                            y: 0.1,
                            width: 0.9,
                            height: 0.4,
                            label: "选区",
                          };
                          setSelectedBox(firstBox);
                          setRegionResult(null);
                          setRegionModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/20"
                      >
                        <Sparkles className="h-3 w-3" />
                        圈选提问
                      </button>
                      {snapshotTab === "ppt" ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="rounded-full border border-stroke p-1.5"
                            onClick={() => {
                              const index = pptSnapshots.findIndex((item) => item.id === activeSnapshot.id);
                              const previous = pptSnapshots[(index - 1 + pptSnapshots.length) % pptSnapshots.length];
                              if (previous) setActiveSnapshotId(previous.id);
                            }}
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="rounded-full border border-stroke p-1.5"
                            onClick={() => {
                              const index = pptSnapshots.findIndex((item) => item.id === activeSnapshot.id);
                              const next = pptSnapshots[(index + 1) % pptSnapshots.length];
                              if (next) setActiveSnapshotId(next.id);
                            }}
                          >
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {activeSnapshot.lowConfidenceSpans.length > 0 ? (
                    <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-danger/10 px-3 py-2 text-[10px] text-danger">
                      <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      低置信片段：{activeSnapshot.lowConfidenceSpans.join("；")}
                    </p>
                  ) : null}
                  {annotatingSnapshotId === activeSnapshot.id ? (
                    <StylusCanvas
                      sessionId={sessionId}
                      blockId={`snapshot:${activeSnapshot.id}`}
                      snapshotId={activeSnapshot.id}
                      backgroundImageUrl={mediaUrl(activeSnapshot.imageUrl)}
                      backdropOptions={stylusBackdropOptions}
                      remoteSyncVersion={annotationSyncTick}
                      onNoteCreated={() => void refreshNotes()}
                      onClose={() => setAnnotatingSnapshotId(null)}
                      className="mt-3"
                    />
                  ) : null}
                </div>
              ) : (
                <p className="mt-4 rounded-xl border border-dashed border-stroke px-4 py-8 text-center text-[12px] text-fg-subtle">
                  还没有板书或 PPT。采集页拍摄板书，或上传 PDF 幻灯片。
                </p>
              )}
            </section>
          </div>

          <SplitterHandle value={splitPercent} onChange={changeSplit} />

          <div className="flex min-w-0 flex-col gap-4" data-testid="review-right-pane">
            {/* 课堂互动与作业提取 */}
            <section className="card order-1 min-w-0 p-4 sm:p-5" data-testid="classroom-events">
              <div className="flex items-center justify-between gap-2 border-b border-stroke pb-3">
                <div className="flex items-center gap-2">
                  <h2 className="font-serif text-[17px] font-medium text-fg">课堂互动与作业</h2>
                  <span className="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[10px] text-fg-subtle">
                    {classEvents.length} 项
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void extractClassroomEvents()}
                  disabled={extractingEvents}
                  className="btn-ghost !min-h-[30px] !px-2.5 !py-1 !text-[11px]"
                >
                  <Sparkles className={cn("h-3.5 w-3.5 text-primary", extractingEvents && "animate-spin")} />
                  {extractingEvents ? "提取中…" : "一键提取"}
                </button>
              </div>

              {classEvents.length === 0 ? (
                <p className="mt-3 text-[12px] text-fg-subtle">
                  暂无提取事件。点击上方「一键提取」从课堂录音中自动提取随堂作业、重点与提问。
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {classEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="rounded-lg border border-stroke bg-surface-muted/30 p-2.5 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 font-medium text-[11px] text-fg">
                          {ev.eventType === "homework"
                            ? "作业"
                            : ev.eventType === "question"
                              ? "提问"
                              : ev.eventType === "quiz"
                                ? "小测"
                                : "重点"}
                        </span>
                        {ev.atMs !== null && ev.atMs !== undefined ? (
                          <button
                            type="button"
                            onClick={() => locateTimeAnchor(ev.atMs)}
                            className="inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
                          >
                            <Volume2 className="h-3 w-3" />
                            {formatClock(ev.atMs)}
                          </button>
                        ) : null}
                      </div>
                      <p className="mt-1.5 text-fg leading-relaxed">{ev.promptMd || ev.title}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card order-3 min-w-0 p-4 sm:p-5" data-testid="live-summary">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-[11px] font-medium text-fg-subtle">流式摘要</p>
                  <h2 className="mt-1 font-serif text-[17px] font-medium text-fg">实时推导摘要</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-md border border-stroke bg-surface-muted px-2 py-0.5 font-mono text-[10px] text-fg-subtle"
                    data-testid="stream-state"
                  >
                    {summaryStream.state.phase === "streaming"
                      ? "推导中"
                      : summaryStream.state.phase === "connecting"
                        ? "连接中"
                        : summaryStream.state.phase === "done"
                          ? "已完成"
                          : summaryStream.state.phase === "error"
                            ? "异常"
                            : "就绪"}
                  </span>
                  {summaryPath && (summaryStream.state.phase === "connecting" || summaryStream.state.phase === "streaming") ? (
                    <button
                      type="button"
                      data-testid="stream-stop"
                      onClick={summaryStream.abort}
                      className="btn-ghost !min-h-[30px] !px-2.5 !py-1 !text-[11px]"
                    >
                      停止
                    </button>
                  ) : null}
                  {summaryPath && (summaryStream.state.phase === "error" || summaryStream.state.phase === "aborted") ? (
                    <button
                      type="button"
                      data-testid="stream-retry"
                      onClick={summaryStream.retry}
                      className="btn-ghost !min-h-[30px] !px-2.5 !py-1 !text-[11px]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      重试
                    </button>
                  ) : null}
                </div>
              </div>

              {summaryPath ? (
                <div className="mt-3 space-y-3">
                  <details
                    className="rounded-lg border border-stroke bg-surface-muted/40 px-3 py-2 text-[12px]"
                    data-testid="stream-thinking-details"
                  >
                    <summary className="cursor-pointer font-medium text-fg-muted">思考过程</summary>
                    <div
                      className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-fg-subtle"
                      data-testid="stream-thinking"
                    >
                      {summaryStream.state.thinking || "（暂无思考增量）"}
                    </div>
                  </details>
                  <div
                    className="min-w-0 rounded-lg border border-stroke bg-surface p-3"
                    data-testid="stream-tokens"
                  >
                    {summaryStream.state.tokens ? (
                      <KatexMarkdown
                        content={summaryStream.state.tokens}
                        compact
                        streaming={
                          summaryStream.state.phase === "streaming" ||
                          summaryStream.state.phase === "connecting"
                        }
                      />
                    ) : (
                      <p className="text-[12px] text-fg-subtle">
                        {summaryStream.state.phase === "error"
                          ? "回答中断，可点击重试；已接收内容已保留。"
                          : "正在等待正文增量…"}
                      </p>
                    )}
                  </div>
                  {summaryStream.state.errorCode ? (
                    <p className="font-mono text-[11px] text-danger" data-testid="stream-error">
                      {summaryStream.state.errorCode} · {summaryStream.state.message}
                    </p>
                  ) : null}
                  {summaryStream.state.warnings.length > 0 ? (
                    <ul className="space-y-1 rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-[11px] text-warning">
                      {summaryStream.state.warnings.map((warning) => (
                        <li key={`${warning.code}-${warning.message}`}>
                          {warning.code} · {warning.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {summaryStream.state.citations.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5" data-testid="stream-citations">
                      {summaryStream.state.citations.map((citation) => (
                        <span
                          key={`${citation.evidenceId}-${citation.pptPageNum ?? citation.audioStartMs ?? ""}`}
                          className="rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-[10px] text-primary"
                        >
                          {citation.pptPageNum
                            ? `课件第 ${citation.pptPageNum} 页`
                            : citation.audioStartMs !== null && citation.audioStartMs !== undefined
                              ? formatClock(citation.audioStartMs)
                              : citation.evidenceId}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {summaryStream.state.phase === "done" ? (
                    <p className="font-mono text-[10px] text-fg-subtle">
                      {summaryStream.state.latencyMs ? `耗时 ${(summaryStream.state.latencyMs / 1000).toFixed(1)} 秒` : "已完成"}
                      {summaryStream.state.groundingRatio !== undefined
                        ? ` · 依据覆盖率 ${percent(summaryStream.state.groundingRatio)}`
                        : ""}
                    </p>
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="summary-start"
                  onClick={() => setSummaryPath(`/sessions/${sessionId}/live-summary/stream`)}
                  className="btn-primary mt-3 !min-h-[36px] !px-3.5 !py-1.5 !text-[12px]"
                >
                  <FileCheck className="h-3.5 w-3.5" />
                  生成实时摘要
                </button>
              )}
            </section>

            <section className="card order-1 min-w-0 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] font-medium text-fg-subtle">推导笔记</p>
                  <h2 className="mt-1 font-serif text-[17px] font-medium text-fg">可追溯笔记</h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                  <button
                    type="button"
                    data-testid="session-proof-tree-toggle"
                    onClick={() => setProofTreeOpen((v) => !v)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-sans text-[11px] font-medium transition",
                      proofTreeOpen
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100/70",
                    )}
                  >
                    <GitBranch className="h-3 w-3" />
                    <span>{proofTreeOpen ? "收起证明树" : "证明树"}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="session-bilingual-toggle"
                    onClick={() => setBilingualOpen((v) => !v)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-sans text-[11px] font-medium transition",
                      bilingualOpen
                        ? "border-primary bg-primary text-white"
                        : "border-primary/25 bg-primary/8 text-primary hover:bg-primary/15",
                    )}
                  >
                    <Languages className="h-3 w-3" />
                    <span>{bilingualOpen ? "退出双语对照" : "双语对照"}</span>
                  </button>
                  <span className="rounded-md border border-success-border bg-success-soft px-2 py-0.5 text-success">
                    覆盖 {percent(coverage)}
                  </span>
                  <span className="rounded-md border border-warning-border bg-warning-soft px-2 py-0.5 text-warning">
                    待复核 {reviewCount}
                  </span>
                  <span className="rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-primary">
                    已核对 {verifiedCount}
                  </span>
                </div>
              </div>

              {proofTreeOpen ? (
                <div className="mt-4">
                  <ProofTreePanel
                    sessionId={sessionId}
                    onJumpAudio={(ms) => locateTimeAnchor(ms)}
                    onSelectNote={(noteId) => setActiveBlockId(noteId)}
                  />
                </div>
              ) : null}

              {bilingualOpen && blocks.length > 0 ? (
                <div className="mt-4">
                  <BilingualReader
                    blocks={blocks.map((b) => b.contentMd)}
                    courseId={detail?.session.courseId}
                    courseName={detail?.session.courseName}
                  />
                </div>
              ) : null}

              <div className="mt-4 flex gap-1 rounded-lg border border-stroke bg-surface-muted/50 p-0.5 text-[11px]">
                {(
                  [
                    ["all", `全部 ${blocks.length}`],
                    ["review", `待复核 ${reviewCount}`],
                    ["verified", `已核对 ${verifiedCount}`],
                  ] as Array<[Filter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={cn(
                      "flex-1 rounded-md px-2 py-1 font-mono transition-colors",
                      filter === key ? "bg-surface font-medium text-fg shadow-xs" : "text-fg-subtle hover:text-fg",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap gap-2 lg:hidden">
                <Link
                  href={`/capture?sessionId=${sessionId}`}
                  data-testid="continue-capture"
                  className="btn-ghost flex-1 justify-center"
                >
                  继续记录这堂课
                </Link>
                <button
                  type="button"
                  onClick={() => setEvidenceOpen(true)}
                  className="btn-ghost flex-1 justify-center"
                >
                  <Headphones className="h-4 w-4" />
                  查看证据
                </button>
              </div>
            </section>

            {filteredBlocks.length === 0 ? (
              <section className="card order-2 p-8 text-center">
                <BookOpen className="mx-auto h-6 w-6 text-fg-subtle opacity-50" />
                <h3 className="mt-3 font-serif text-[17px] font-medium text-fg">还没有整理好的课堂笔记</h3>
                <p className="mx-auto mt-2 max-w-xs text-[12px] leading-relaxed text-fg-muted">
                  一键调用 AI 整理课堂笔记，自动关联对应录音时间与板书画面，方便随时回溯。
                </p>
                <button type="button" onClick={() => void compile()} disabled={compiling} className="btn-primary mt-4">
                  <FileCheck className="h-4 w-4" />
                  {compiling ? "整理中…" : "智能整理这堂课"}
                </button>
              </section>
            ) : (
              filteredBlocks.map((block) => (
                <article
                  key={block.id}
                  id={`note-${block.id}`}
                  data-testid="review-note"
                  data-block-id={block.id}
                  data-needs-review={block.needsReview && !block.userVerified ? "true" : "false"}
                  className={cn(
                    "order-2 min-w-0 rounded-xl border bg-surface p-4 shadow-xs transition-colors duration-150",
                    block.needsReview && !block.userVerified
                      ? "border-l-2 border-l-warning border-t-stroke border-r-stroke border-b-stroke"
                      : block.userVerified
                        ? "border-l-2 border-l-primary border-t-stroke border-r-stroke border-b-stroke"
                        : "border-stroke",
                    activeBlockId === block.id && "ring-1 ring-primary/40",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-stroke bg-surface-muted px-2 py-0.5 font-mono text-[10px] text-fg">
                        {block.blockType}
                      </span>
                      <ConfidenceBadge
                        score={block.confidenceScore}
                        needsReview={block.needsReview}
                        verified={block.userVerified}
                      />
                    </div>
                    <span className="font-mono text-[10px] text-fg-subtle">#{block.orderIndex + 1}</span>
                  </div>

                  <div
                    className="sp-math-block-card mt-3 min-w-0 max-w-full break-words"
                  >
                    <KatexMarkdown content={block.contentMd} />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {block.evidence.map((link) => (
                      <button
                        key={link.id}
                        type="button"
                        data-evidence-id={link.id}
                        onClick={() => playEvidence(block, link)}
                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-stroke bg-surface-muted/50 px-2 py-0.5 font-mono text-[10px] text-fg-subtle transition-colors hover:border-stroke-strong hover:text-fg"
                      >
                        {link.audioSegmentId ? <Headphones className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}
                        <span className="truncate">{evidenceLabel(link)}</span>
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stroke pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        const audioLink = block.evidence.find((link) => link.audioSegmentId) ?? block.evidence[0];
                        if (audioLink) playEvidence(block, audioLink);
                      }}
                      className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      证据回听
                    </button>
                    <button
                      type="button"
                      data-testid="open-review-drawer"
                      onClick={() => setDrawerBlockId(block.id)}
                      className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      复核 / 修正
                    </button>
                    <button
                      type="button"
                      data-testid="open-stylus"
                      onClick={() => setAnnotatingBlockId((previous) => (previous === block.id ? null : block.id))}
                      className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px]"
                    >
                      手写批注
                    </button>
                    <button
                      type="button"
                      data-testid="note-block-delete"
                      onClick={() => setDeleteTarget({ kind: "note", block })}
                      className="btn-ghost !min-h-[32px] !px-2.5 !py-1 !text-[11px] text-fg-subtle hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                    {block.needsReview && !block.userVerified ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-warning">
                        <AlertTriangle className="h-3 w-3" />
                        低置信，请核对
                      </span>
                    ) : null}
                  </div>

                  {annotatingBlockId === block.id ? (
                    <StylusCanvas
                      sessionId={sessionId}
                      blockId={block.id}
                      backdropOptions={stylusBackdropOptions}
                      remoteSyncVersion={annotationSyncTick}
                      onNoteCreated={() => void refreshNotes()}
                      className="mt-3"
                    />
                  ) : null}
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {drawerBlock ? (
        <CorrectionDrawer
          block={drawerBlock}
          detail={detail as SessionDetail}
          onClose={() => setDrawerBlockId(null)}
          onSaved={handleSaved}
          onAccepted={handleAccepted}
          onRefresh={() => void load()}
        />
      ) : null}

      {/* 平板/手机圈选提问弹窗 */}
      <Dialog
        open={Boolean(regionModalOpen && activeSnapshot)}
        onClose={() => setRegionModalOpen(false)}
        placement="bottom"
        title={
          <span className="inline-flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </span>
            <span>公式与板书圈选提问</span>
          </span>
        }
        description="直接在下方板书图上拖拽框选想要追问的公式区域"
      >
        {activeSnapshot ? (
          <div className="space-y-4">
            {/* 可拖拽框选的板书图预览 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                <span>{selectedBox ? "已框选区域（可重新拖拽调整）" : "拖动手指/鼠标在图上框选公式区域"}</span>
                {selectedBox ? (
                  <button
                    type="button"
                    onClick={() => setSelectedBox(null)}
                    className="text-primary hover:underline"
                  >
                    重置选区
                  </button>
                ) : null}
              </div>
              <div
                ref={regionImgWrapRef}
                onPointerDown={handleRegionPointerDown}
                onPointerMove={handleRegionPointerMove}
                onPointerUp={handleRegionPointerUp}
                onPointerCancel={handleRegionPointerUp}
                className="relative select-none touch-none overflow-hidden rounded-xl border border-stroke bg-surface-muted cursor-crosshair"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mediaUrl(activeSnapshot.imageUrl)}
                  alt="选区参考"
                  draggable={false}
                  className="pointer-events-none max-h-52 w-full object-contain"
                />
                {selectedBox && (
                  <div
                    className="pointer-events-none absolute border-2 border-primary bg-primary/20"
                    style={{
                      left: `${selectedBox.x * 100}%`,
                      top: `${selectedBox.y * 100}%`,
                      width: `${selectedBox.width * 100}%`,
                      height: `${selectedBox.height * 100}%`,
                    }}
                  >
                    <span className="absolute -top-4 left-0 rounded bg-primary px-1 text-[9px] text-white">
                      {selectedBox.label || "选区"}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Quick questions */}
            <div className="flex flex-wrap gap-1.5">
              {[
                "这个公式是如何推导出来的？",
                "该参数有什么物理/工程含义？",
                "老师课上是如何讲解这部分的？",
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setRegionQuestion(q)}
                  className="rounded-lg border border-stroke bg-surface-muted/40 px-2.5 py-1 text-[11px] text-fg-muted hover:border-primary hover:text-primary"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Question input */}
            <textarea
              rows={2}
              value={regionQuestion}
              onChange={(e) => setRegionQuestion(e.target.value)}
              placeholder="针对圈选区域输入你的疑问…"
              className="input-base w-full"
            />

            {regionError ? (
              <p
                role="alert"
                className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger"
              >
                {regionError}{" "}
                <Link href="/settings/models" className="font-medium underline">
                  检查模型配置
                </Link>
              </p>
            ) : null}

            {/* Submit button */}
            <button
              type="button"
              disabled={regionAsking}
              onClick={handleRegionAsk}
              className="liquid-glass-primary pressable flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-[13px] font-medium disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {regionAsking ? "正在关联前后录音与板书解析…" : "提问并自动存入课堂笔记"}
            </button>

            {/* Result view */}
            {regionResult && (
              <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
                <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                  <span>AI 助教解答</span>
                  <span>耗时 {(regionResult.latencyMs / 1000).toFixed(1)} 秒</span>
                </div>
                <div className="text-[13px]">
                  <KatexMarkdown content={regionResult.answerMd} />
                </div>
                {regionResult.matchedLatex?.length > 0 && (
                  <div className="rounded-lg border border-stroke bg-surface p-2.5 text-[12px]">
                    <span className="mb-1 block text-[11px] text-fg-subtle">匹配公式：</span>
                    {regionResult.matchedLatex.map((f, idx) => (
                      <div key={idx} className="my-1">
                        <KatexMarkdown content={`$$${f}$$`} compact />
                      </div>
                    ))}
                  </div>
                )}
                {regionResult.savedNoteId && (
                  <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    ✓ 已将该回答与位置标记自动存入笔记列表
                  </p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Dialog>

      {detail ? (
        <AddToTopicModal
          open={topicModalOpen}
          onClose={() => setTopicModalOpen(false)}
          itemType={detail.session.sessionMode === "meeting" ? "meeting" : "session"}
          itemId={detail.session.id}
          itemTitle={detail.session.title}
          itemSnippet={`${detail.session.courseName} · ${detail.noteBlocks.length} 条笔记`}
        />
      ) : null}

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteAction}
        importance={deleteTarget?.kind === "session" ? "high" : "medium"}
        title={
          deleteTarget?.kind === "session"
            ? `删除整节课堂「${detail?.session.title ?? ""}」？`
            : deleteTarget?.kind === "segment"
              ? "删除这段录音音频？"
              : "删除这条课堂笔记？"
        }
        description={
          deleteTarget?.kind === "session"
            ? `当前课堂包含 ${detail?.audioSegments.length ?? 0} 段录音、${detail?.noteBlocks.length ?? 0} 条结构化笔记与 ${detail?.snapshots.length ?? 0} 张板书/课件。`
            : deleteTarget?.kind === "segment"
              ? `时间段 ${formatClock(deleteTarget.segment.startMs)} → ${formatClock(deleteTarget.segment.endMs)}，删除后对应原声溯源也将移除。`
              : "将同步清理该笔记的向量检索索引与证据链接。"
        }
      />
    </AppShell>
  );
}
