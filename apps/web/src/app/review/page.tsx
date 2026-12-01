"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  CloudOff,
  Flame,
  ImageIcon,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { FocusPomodoroBar } from "@/components/focus-pomodoro-bar";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { MasteryCheckCard } from "@/components/mastery-check-card";
import { ReviewQueueDrawer } from "@/components/review-queue-drawer";
import { WeaknessProfileCard } from "@/components/weakness-profile-card";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { ReviewCardSkeleton } from "@/components/ui/skeleton";
import { hapticSuccess, hapticTap } from "@/lib/haptics";
import {
  askRagQuestion,
  askSocraticTutor,
  errorMessage,
  toApiError,
  typedCall,
} from "@/lib/api";
import { capturePhoto, isOnline, pickPhoto } from "@/lib/device";
import {
  getPendingReviewCount,
  queueOfflineFlashcardReview,
  readFlashcardsCache,
  syncOfflineFlashcardReviews,
  writeFlashcardsCache,
} from "@/lib/offline-review";
import { buildSessionLink } from "@/lib/session-link";
import { filterRealCourses } from "@/lib/course-filters";
import { exportAnkiApkg } from "@/lib/export-service";
import type {
  ApiCitation,
  ApiSocraticAnswer,
  ClassEventOut,
  Course,
  FlashcardOut,
} from "@/lib/types";
import { useIdempotency } from "@/lib/use-idempotency";
import { cn } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

/** 格式化ms。 */
function formatMs(ms?: number | null): string {
  if (ms === null || ms === undefined || ms < 0) return "00:00";
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

const RATINGS = [
  { quality: 1, label: "忘记", color: "border-danger/30 text-danger hover:bg-danger/10" },
  { quality: 3, label: "模糊", color: "border-amber-500/30 text-amber-600 hover:bg-amber-500/10" },
  { quality: 4, label: "记得", color: "border-primary/30 text-primary hover:bg-primary/10" },
  { quality: 5, label: "秒答", color: "border-success/30 text-success hover:bg-success/10" },
];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  citations?: ApiCitation[];
  isSocratic?: boolean;
}

/** UI 组件：渲染复习页content界面与交互。 */
function ReviewContent() {
  const searchParams = useSearchParams();
  const focusedCardId = searchParams.get("card");
  const courseIdParam = searchParams.get("courseId");
  const tabParam = searchParams.get("tab");
  const modeParam = searchParams.get("mode");
  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).filter(
        (s) => s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes",
      ),
    [sessionsQuery.data],
  );

  // 顶部 3 段切换：[ 今日待背 ] | [ 全部闪卡库 ] | [ 推导答疑 ]
  const [activeSegment, setActiveSegment] = useState<"tasks" | "library" | "qa">(
    tabParam === "qa" || modeParam === "socratic"
      ? "qa"
      : tabParam === "library"
        ? "library"
        : "tasks",
  );

  // 全部闪卡库状态（整合原 /flashcards 能力，支持检索、新建、在线编辑与 Anki 导出）
  const [allCards, setAllCards] = useState<FlashcardOut[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [libraryCourseId, setLibraryCourseId] = useState<string>(courseIdParam || "all");
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryFlipped, setLibraryFlipped] = useState<Record<string, boolean>>({});
  const [createCardOpen, setCreateCardOpen] = useState(false);
  const [createCardCourseId, setCreateCardCourseId] = useState("");
  const [createCardFront, setCreateCardFront] = useState("");
  const [createCardBack, setCreateCardBack] = useState("");
  const [creatingCard, setCreatingCard] = useState(false);
  const [editingCard, setEditingCard] = useState<FlashcardOut | null>(null);
  const [editCardFront, setEditCardFront] = useState("");
  const [editCardBack, setEditCardBack] = useState("");
  const [savingCardEdit, setSavingCardEdit] = useState(false);
  const [exportingAnki, setExportingAnki] = useState(false);

  // 闪卡状态
  const [cards, setCards] = useState<FlashcardOut[]>([]);
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [loadingCards, setLoadingCards] = useState(true);
  const [gradingCard, setGradingCard] = useState(false);
  const [generateSessionId, setGenerateSessionId] = useState("");
  const [genSessionPickerOpen, setGenSessionPickerOpen] = useState(false);
  const [generatingCards, setGeneratingCards] = useState(false);
  const [deleteCardTarget, setDeleteCardTarget] = useState<FlashcardOut | null>(null);

  // 作业清单状态
  const [homeworkList, setHomeworkList] = useState<ClassEventOut[]>([]);
  const [loadingHomework, setLoadingHomework] = useState(false);

  // 待复核状态
  const [reviewDrawerOpen, setReviewDrawerOpen] = useState(false);
  const [reviewDrawerSessionId, setReviewDrawerSessionId] = useState("");
  const [needsReviewCount, setNeedsReviewCount] = useState(0);

  // AI 问答状态
  const [selectedCourse, setSelectedCourse] = useState<string>("all");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [inputQuery, setInputQuery] = useState("");
  const [sendingQuery, setSendingQuery] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // 苏格拉底推导题抽屉
  const [socraticOpen, setSocraticOpen] = useState(modeParam === "socratic");
  const [socraticText, setSocraticText] = useState("");
  const [socraticImage, setSocraticImage] = useState<string | null>(null);
  const [socraticLevel, setSocraticLevel] = useState<1 | 2 | 3>(1);
  const [socraticLoading, setSocraticLoading] = useState(false);
  const [socraticResult, setSocraticResult] = useState<ApiSocraticAnswer | null>(null);
  const [socraticHintsHidden, setSocraticHintsHidden] = useState(false);
  const [weaknessRefreshTick, setWeaknessRefreshTick] = useState(0);

  useEffect(() => {
    if (tabParam === "qa") setActiveSegment("qa");
    if (tabParam === "library") setActiveSegment("library");
    if (modeParam === "socratic") {
      setActiveSegment("qa");
      setSocraticOpen(true);
    }
  }, [tabParam, modeParam]);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offlineCachedAt, setOfflineCachedAt] = useState<number | null>(null);
  const [pendingOfflineRatings, setPendingOfflineRatings] = useState(0);
  const [syncingRatings, setSyncingRatings] = useState(false);
  const { run } = useIdempotency();

  // 课程列表（过滤伪课程并按规范名去重）
  const courses = useMemo(() => {
    const raw: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    ((coursesQuery.data ?? []) as Course[]).forEach((c) => {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        raw.push({ id: c.id, name: c.name });
      }
    });
    sessions.forEach((s) => {
      if (s.courseId && s.courseName && !seenIds.has(s.courseId)) {
        seenIds.add(s.courseId);
        raw.push({ id: s.courseId, name: s.courseName });
      }
    });
    return filterRealCourses(raw);
  }, [coursesQuery.data, sessions]);

  const courseNameMap = useMemo(() => {
    const map = new Map<string, string>();
    ((coursesQuery.data ?? []) as Course[]).forEach((c) => map.set(c.id, c.name));
    sessions.forEach((s) => {
      if (s.courseId && s.courseName && !map.has(s.courseId)) map.set(s.courseId, s.courseName);
    });
    return map;
  }, [coursesQuery.data, sessions]);

  const loadAllLibraryCards = useCallback(async () => {
    setLoadingLibrary(true);
    try {
      if (!isOnline()) {
        const cached = await readFlashcardsCache();
        if (cached) setAllCards(cached.cards);
        return;
      }
      const rows = await typedCall<FlashcardOut[]>("/flashcards?limit=200");
      const safe = Array.isArray(rows) ? rows : [];
      setAllCards(safe);
      void writeFlashcardsCache(safe);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoadingLibrary(false);
    }
  }, []);

  useEffect(() => {
    if (activeSegment === "library") {
      void loadAllLibraryCards();
    }
  }, [activeSegment, loadAllLibraryCards]);

  // 加载今日闪卡（支持断网离线刷到期闪卡 + 联网自动同步评分）
  const loadDueCards = useCallback(async () => {
    setLoadingCards(true);
    const pendingBefore = await getPendingReviewCount();
    setPendingOfflineRatings(pendingBefore);

    if (!isOnline()) {
      const cached = await readFlashcardsCache({ dueOnly: true, courseId: courseIdParam });
      if (cached) {
        setCards(cached.cards);
        setOfflineCachedAt(cached.updatedAt);
        setError(null);
      }
      setCardIndex(0);
      setFlipped(false);
      setLoadingCards(false);
      return;
    }

    try {
      if (pendingBefore > 0) {
        const res = await syncOfflineFlashcardReviews();
        setPendingOfflineRatings(res.remaining);
        if (res.synced > 0) {
          setNotice(`网络已恢复，已自动同步 ${res.synced} 条离线闪卡评分！`);
        }
      }
      const qs = courseIdParam
        ? `/flashcards?dueOnly=true&courseId=${encodeURIComponent(courseIdParam)}`
        : "/flashcards?dueOnly=true";
      const due = await typedCall<FlashcardOut[]>(qs);
      setOfflineCachedAt(null);
      void writeFlashcardsCache(due);
      if (focusedCardId) {
        try {
          const focused = due.find((card) => card.id === focusedCardId)
            ?? await typedCall<FlashcardOut>(`/flashcards/${encodeURIComponent(focusedCardId)}`);
          setCards([focused, ...due.filter((card) => card.id !== focusedCardId)]);
        } catch (caught) {
          setCards(due);
          setError(errorMessage(caught).message);
        }
      } else {
        setCards(due);
      }
      setCardIndex(0);
      setFlipped(false);
    } catch (caught) {
      const apiErr = toApiError(caught);
      if (apiErr.category === "network") {
        const cached = await readFlashcardsCache({ dueOnly: true, courseId: courseIdParam });
        if (cached) {
          setCards(cached.cards);
          setOfflineCachedAt(cached.updatedAt);
          setError(null);
          setCardIndex(0);
          setFlipped(false);
          return;
        }
      }
      setError(errorMessage(caught).message);
    } finally {
      setLoadingCards(false);
    }
  }, [courseIdParam, focusedCardId]);

  useEffect(() => {
    const onOnline = () => {
      void (async () => {
        const res = await syncOfflineFlashcardReviews();
        setPendingOfflineRatings(res.remaining);
        if (res.synced > 0) {
          setNotice(`已联网自动同步 ${res.synced} 条离线复习评分！`);
          void loadDueCards();
        }
      })();
    };
    const onSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ synced?: number; remaining?: number }>).detail;
      if (typeof detail?.remaining === "number") {
        setPendingOfflineRatings(detail.remaining);
      } else {
        void getPendingReviewCount().then(setPendingOfflineRatings);
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("scholarpulse:review-synced", onSynced);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("scholarpulse:review-synced", onSynced);
    };
  }, [loadDueCards]);

  // 加载作业清单
  const loadHomework = useCallback(async () => {
    setLoadingHomework(true);
    try {
      const data = await typedCall<ClassEventOut[]>("/homework?status=all");
      setHomeworkList(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoadingHomework(false);
    }
  }, []);

  // 统计待复核数量
  useEffect(() => {
    let count = 0;
    sessions.forEach((s) => {
      if (s.needsReviewCount) count += s.needsReviewCount;
    });
    setNeedsReviewCount(count);
  }, [sessions]);

  // 首次加载
  useEffect(() => {
    void loadDueCards();
    void loadHomework();
  }, [loadDueCards, loadHomework]);

  // 默认候选课堂
  useEffect(() => {
    const candidate = sessions.find((s) => s.noteBlockCount > 0);
    if (candidate) {
      setGenerateSessionId((prev) => prev || candidate.id);
      setReviewDrawerSessionId((prev) => prev || candidate.id);
    }
  }, [sessions]);

  // 待完成作业
  const pendingHomework = useMemo(
    () => homeworkList.filter((item) => item.status !== "done"),
    [homeworkList],
  );

  // 闪卡评分（断网或弱网失败时自动本地计分入队，联网后幂等同步）
  async function handleGrade(quality: number) {
    const currentCard = cards[cardIndex];
    if (!currentCard || gradingCard) return;

    const advanceToNext = (offlineMode: boolean) => {
      if (cardIndex + 1 < cards.length) {
        hapticTap();
        setCardIndex((i) => i + 1);
        setFlipped(false);
        if (offlineMode) {
          setNotice("离线评分已暂存本机，联网后将自动同步进度。");
        }
      } else {
        hapticSuccess();
        setCards([]);
        setNotice(
          offlineMode
            ? "离线到期闪卡已全部刷完！评分已保存在本机，恢复网络后将自动同步。"
            : "今日闪卡复习全部完成！",
        );
      }
    };

    setGradingCard(true);
    setError(null);
    try {
      if (!isOnline()) {
        const queued = await queueOfflineFlashcardReview(currentCard, quality);
        setPendingOfflineRatings(queued.pendingCount);
        advanceToNext(true);
        return;
      }

      const updated = await run(async (key) =>
        typedCall<FlashcardOut>(`/flashcards/${currentCard.id}/review`, {
          method: "POST",
          body: JSON.stringify({ quality }),
          headers: { "Idempotency-Key": key },
        }),
      );
      if (updated?.id) {
        void writeFlashcardsCache([updated]);
      }
      advanceToNext(false);
    } catch (caught) {
      const apiErr = toApiError(caught);
      if (apiErr.category === "network" || !isOnline()) {
        const queued = await queueOfflineFlashcardReview(currentCard, quality);
        setPendingOfflineRatings(queued.pendingCount);
        setOfflineCachedAt((prev) => prev ?? Date.now());
        advanceToNext(true);
        return;
      }
      setError(errorMessage(caught).message);
    } finally {
      setGradingCard(false);
    }
  }

  // 生成新闪卡
  async function handleGenerateCards() {
    if (!generateSessionId || generatingCards) return;
    setGeneratingCards(true);
    setError(null);
    setNotice(null);
    try {
      const generated = await typedCall<FlashcardOut[]>(
        `/sessions/${generateSessionId}/flashcards/generate`,
        {
          method: "POST",
          body: JSON.stringify({ maxCards: 8 }),
        },
      );
      setCards(generated);
      setCardIndex(0);
      setFlipped(false);
      setNotice(`已从课堂生成 ${generated.length} 张新闪卡`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setGeneratingCards(false);
    }
  }

  // 勾选作业完成
  async function toggleHomework(item: ClassEventOut) {
    const nextStatus = item.status === "done" ? "pending" : "done";
    try {
      const updated = await typedCall<ClassEventOut>(`/events/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setHomeworkList((prev) =>
        prev.map((hw) => (hw.id === item.id ? updated : hw)),
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  // 发送 AI 问答
  async function handleSendQuery(e?: React.FormEvent) {
    e?.preventDefault();
    const query = inputQuery.trim();
    if (!query || sendingQuery) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: query,
    };
    setChatMessages((prev) => [...prev, userMsg]);
    setInputQuery("");
    setSendingQuery(true);
    setError(null);

    try {
      const courseId = selectedCourse === "all" ? undefined : selectedCourse;
      const res = await askRagQuestion(query, courseId);
      const aiMsg: ChatMessage = {
        id: `ai-${Date.now()}`,
        role: "assistant",
        content: res.answerMd || "未检索到相符内容，请尝试更换关键词提问。",
        thinking: `检索知识模型: ${res.model} · 耗时 ${res.latencyMs}ms · 召回依据: ${res.retrievedNoteIds.length} 处课堂切片`,
        citations: res.citations,
      };
      setChatMessages((prev) => [...prev, aiMsg]);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSendingQuery(false);
      setTimeout(() => {
        chatScrollRef.current?.scrollTo({
          top: chatScrollRef.current.scrollHeight,
          behavior: "smooth",
        });
      }, 100);
    }
  }

  // 苏格拉底推导诊断请求
  async function handleSocraticDiagnose(targetLevel?: 1 | 2 | 3) {
    const level = targetLevel ?? socraticLevel;
    if (!socraticText.trim() && !socraticImage) {
      setError("请先输入推导步骤或上传推导题目照片");
      return;
    }

    setSocraticLoading(true);
    setError(null);
    try {
      const res = await askSocraticTutor({
        derivation_text: socraticText,
        image_base64: socraticImage ? socraticImage.split(",")[1] || socraticImage : null,
        mime_type: socraticImage ? "image/jpeg" : null,
        hint_level: level,
      });
      setSocraticResult(res);
      setSocraticLevel(level);
      setSocraticHintsHidden(false);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSocraticLoading(false);
    }
  }

  // 拍照或选图
  async function handlePickSocraticPhoto(fromCamera: boolean) {
    try {
      const res = fromCamera ? await capturePhoto() : await pickPhoto();
      if (res.status === "ok") {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setSocraticImage(reader.result);
          }
        };
        reader.readAsDataURL(res.blob);
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  // 创建新闪卡（同时同步「今日待背」与「全部闪卡库」，杜绝假空骨架屏与数字不同步）
  async function handleCreateManualCard(e: React.FormEvent) {
    e.preventDefault();
    if (!createCardFront.trim() || !createCardBack.trim() || creatingCard) return;
    setCreatingCard(true);
    setError(null);
    try {
      const targetCourseId =
        createCardCourseId || (libraryCourseId !== "all" ? libraryCourseId : courseIdParam || "");
      const created = await typedCall<FlashcardOut>("/flashcards/from-agent", {
        method: "POST",
        body: JSON.stringify({
          sourceId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          courseId: targetCourseId || null,
          frontMd: createCardFront.trim(),
          backMd: createCardBack.trim(),
        }),
      });
      setAllCards((prev) => [created, ...prev]);
      setCards((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setCreateCardOpen(false);
      setCreateCardFront("");
      setCreateCardBack("");
      setNotice("闪卡已创建并加入今日复习队列。");
      void writeFlashcardsCache([created]);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreatingCard(false);
    }
  }

  /** 打开复习页内嵌闪卡的编辑弹窗并回填原内容。 */
  function openEditFlashcard(card: FlashcardOut) {
    setEditingCard(card);
    setEditCardFront(card.frontMd);
    setEditCardBack(card.backMd);
  }

  /** 提交复习页中对闪卡题面与解析的修改并更新卡片状态。 */
  async function handleSaveFlashcardEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCard || !editCardFront.trim() || !editCardBack.trim() || savingCardEdit) return;
    setSavingCardEdit(true);
    setError(null);
    try {
      const updated = await typedCall<FlashcardOut>(
        `/flashcards/${encodeURIComponent(editingCard.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            frontMd: editCardFront.trim(),
            backMd: editCardBack.trim(),
          }),
        },
      );
      setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setAllCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      void writeFlashcardsCache([updated]);
      setEditingCard(null);
      setNotice("闪卡内容已更新。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingCardEdit(false);
    }
  }

  /** 导出当前复习库中的全部闪卡为 Anki 牌组包。 */
  async function handleExportLibraryAnki() {
    if (exportingAnki) return;
    setExportingAnki(true);
    setError(null);
    try {
      const courseName =
        libraryCourseId !== "all" ? courseNameMap.get(libraryCourseId) : undefined;
      const res = await exportAnkiApkg({
        courseId: libraryCourseId,
        courseName,
      });
      if (res.status === "error") throw new Error(res.message);
      setNotice("已导出 Anki (.apkg) 闪卡包！");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setExportingAnki(false);
    }
  }

  const filteredLibraryCards = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return allCards.filter((card) => {
      if (libraryCourseId !== "all" && card.courseId !== libraryCourseId) return false;
      if (q) {
        const hay = `${card.frontMd} ${card.backMd} ${(card.tags ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allCards, libraryCourseId, librarySearch]);

  const currentCard = cards[cardIndex];
  const noteSessions = useMemo(
    () => sessions.filter((s) => s.noteBlockCount > 0),
    [sessions],
  );
  const selectedGenSession = noteSessions.find((s) => s.id === generateSessionId) ?? null;

  return (
    <AppShell
      active="review"
      title="复习与闪卡"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <Link
          href="/sprint"
          data-testid="review-sprint-link"
          className="pressable inline-flex min-h-[34px] items-center gap-1 rounded-full bg-orange-500/12 px-3 text-[12px] font-semibold text-orange-600 hover:bg-orange-500/18 dark:text-orange-400"
        >
          <Flame className="h-3.5 w-3.5" />
          <span>期末冲刺</span>
        </Link>
      }
    >
      <div className="page-focus space-y-4 pb-6">
        {/* 顶部 3 段胶囊切换：[ 今日待背 ] | [ 全部闪卡库 ] | [ 推导答疑 ] */}
        <div className="liquid-glass-card grid grid-cols-3 gap-1 p-1.5">
          <button
            type="button"
            onClick={() => setActiveSegment("tasks")}
            className={cn(
              "flex items-center justify-center gap-1 rounded-[14px] py-2 text-[12.5px] font-medium transition sm:text-[13.5px]",
              activeSegment === "tasks"
                ? "liquid-glass-primary"
                : "text-fg-subtle hover:text-fg",
            )}
          >
            <CheckSquare className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>今日待背</span>
          </button>
          <button
            type="button"
            data-testid="review-tab-library"
            onClick={() => setActiveSegment("library")}
            className={cn(
              "flex items-center justify-center gap-1 rounded-[14px] py-2 text-[12.5px] font-medium transition sm:text-[13.5px]",
              activeSegment === "library"
                ? "liquid-glass-primary"
                : "text-fg-subtle hover:text-fg",
            )}
          >
            <Layers className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>闪卡库</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSegment("qa")}
            className={cn(
              "flex items-center justify-center gap-1 rounded-[14px] py-2 text-[12.5px] font-medium transition sm:text-[13.5px]",
              activeSegment === "qa"
                ? "liquid-glass-primary"
                : "text-fg-subtle hover:text-fg",
            )}
          >
            <Sparkles className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>推导答疑</span>
          </button>
        </div>

        {/* 专注计时番茄钟（复习时随手开启，时长自动计入学习统计） */}
        <FocusPomodoroBar
          courses={courses}
          defaultCourseId={courseIdParam}
          defaultExpanded={searchParams.get("focus") === "1"}
          source="review"
        />

        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />
        {notice ? (
          <div className="rounded-lg border border-success/30 bg-success/10 px-3.5 py-2.5 text-[12px] text-success">
            {notice}
          </div>
        ) : null}

        {/* ===================== 分段一：今日任务 ===================== */}
        {activeSegment === "tasks" ? (
          <div className="space-y-4">
            {/* 顶部 3 等宽汇总卡：统一液态玻璃与无斜杠 KPI 字体 */}
            <div className="grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById("flashcard-section");
                  el?.scrollIntoView({ behavior: "smooth" });
                }}
                className="liquid-glass-card pressable flex flex-col items-center justify-center p-3.5 text-center transition-transform hover:-translate-y-0.5 sm:p-4"
              >
                <span className="kpi-value">{cards.length}</span>
                <span className="kpi-label mt-1.5">今日闪卡</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById("homework-section");
                  el?.scrollIntoView({ behavior: "smooth" });
                }}
                className="liquid-glass-card pressable flex flex-col items-center justify-center p-3.5 text-center transition-transform hover:-translate-y-0.5 sm:p-4"
              >
                <span className="kpi-value">{pendingHomework.length}</span>
                <span className="kpi-label mt-1.5">待交作业</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const candidate = sessions.find((s) => s.needsReviewCount && s.needsReviewCount > 0) || sessions[0];
                  if (candidate) {
                    setReviewDrawerSessionId(candidate.id);
                    setReviewDrawerOpen(true);
                  }
                }}
                className="liquid-glass-card pressable flex flex-col items-center justify-center p-3.5 text-center transition-transform hover:-translate-y-0.5 sm:p-4"
              >
                <span className="kpi-value text-amber-600">{needsReviewCount}</span>
                <span className="kpi-label mt-1.5">待复核</span>
              </button>
            </div>

            {/* SM-2 居中闪卡复习主舞台 */}
            <section
              id="flashcard-section"
              className="liquid-glass-card p-5"
            >
              {offlineCachedAt || pendingOfflineRatings > 0 ? (
                <div
                  data-testid="review-offline-banner"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-800"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CloudOff className="h-3.5 w-3.5 shrink-0" />
                    {offlineCachedAt
                      ? "离线刷卡模式 · 可正常翻转与打分，联网后自动同步"
                      : `有 ${pendingOfflineRatings} 条离线评分待同步`}
                  </span>
                  {pendingOfflineRatings > 0 ? (
                    <button
                      type="button"
                      data-testid="review-pending-sync-badge"
                      disabled={syncingRatings}
                      onClick={async () => {
                        setSyncingRatings(true);
                        try {
                          const res = await syncOfflineFlashcardReviews();
                          setPendingOfflineRatings(res.remaining);
                          if (res.synced > 0) {
                            setNotice(`已同步 ${res.synced} 条离线闪卡评分！`);
                            void loadDueCards();
                          }
                        } finally {
                          setSyncingRatings(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <RefreshCw className={cn("h-3 w-3", syncingRatings && "animate-spin")} />
                      同步评分 ({pendingOfflineRatings})
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="mb-3 flex items-center justify-between border-b border-stroke/60 pb-2.5">
                <span className="text-[13.5px] font-semibold text-fg">今日智能间隔复习</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateCardOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary hover:bg-primary/18"
                  >
                    <Plus className="h-3 w-3" />
                    <span>新建</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSegment("library")}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>全部闪卡</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {loadingCards ? (
                <ReviewCardSkeleton />
              ) : currentCard ? (
                <div className="space-y-4">
                  {/* 卡片头部信息 */}
                  <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                    <div className="flex items-center gap-1.5 font-mono">
                      <span className="rounded bg-surface-muted px-2 py-0.5 font-medium text-fg">
                        {currentCard.tags?.[0] || "核心概念"}
                      </span>
                      <span>
                        {cardIndex + 1} / {cards.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {currentCard.noteBlockId ? (
                        <Link
                          href={buildSessionLink(currentCard.sessionId, {
                            noteId: currentCard.noteBlockId,
                          })}
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          <BookOpen className="h-3 w-3" />
                          <span>溯源</span>
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        data-testid="review-edit-card-btn"
                        onClick={() => openEditFlashcard(currentCard)}
                        aria-label="编辑此闪卡"
                        className="rounded-lg p-1 text-fg-subtle hover:bg-surface-muted hover:text-primary"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteCardTarget(currentCard)}
                        aria-label="删除此闪卡"
                        className="rounded-lg p-1 text-fg-subtle hover:bg-rose-500/10 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 闪卡点击平滑翻转主体 */}
                  <button
                    type="button"
                    onClick={() => setFlipped(!flipped)}
                    className="block w-full min-h-[140px] rounded-xl border border-stroke bg-surface-muted/30 p-5 text-left transition hover:border-stroke-strong hover:bg-surface-muted/50"
                  >
                    <p className="font-mono text-[10px] text-fg-subtle">
                      {flipped ? "推导解答与结论" : "核心概念与设问"}
                    </p>
                    <div className="mt-2 min-h-[64px] text-[14px] leading-relaxed text-fg">
                      <KatexMarkdown
                        content={flipped ? currentCard.backMd : currentCard.frontMd}
                      />
                    </div>
                    <p className="mt-3 text-center text-[10px] text-fg-subtle">
                      {flipped ? "再次轻点翻回正面" : "轻点卡片平滑翻转看答案与公式"}
                    </p>
                  </button>

                  {/* 翻转后出现的对称 4 键 */}
                  {flipped ? (
                    <div className="grid grid-cols-4 gap-2 pt-1">
                      {RATINGS.map((r) => (
                        <button
                          key={r.quality}
                          type="button"
                          disabled={gradingCard}
                          onClick={() => void handleGrade(r.quality)}
                          className={cn(
                            "flex items-center justify-center rounded-lg border py-2.5 text-[13px] font-medium transition",
                            r.color,
                          )}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                /* 空状态与生成按钮 */
                <div className="space-y-4 py-5 text-center">
                  <CheckCircle2 className="mx-auto h-10 w-10 text-success" />
                  <div>
                    <h3 className="text-[15px] font-medium text-fg">今日闪卡已全部复习完成</h3>
                    <p className="mt-1 text-[12px] text-fg-subtle">
                      保持每日间隔复习，巩固长期记忆。也可从已有课堂即时提取新闪卡。
                    </p>
                  </div>

                  <div className="mx-auto flex max-w-sm items-center gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="review-session-picker-btn"
                      onClick={() => setGenSessionPickerOpen(true)}
                      className="flex min-h-[38px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-stroke bg-surface px-3 text-left text-[12px] text-fg transition hover:border-primary/40"
                    >
                      <span className="truncate">
                        {selectedGenSession
                          ? `${selectedGenSession.courseName} · ${selectedGenSession.title}`
                          : noteSessions.length > 0
                            ? "点击选择来源课堂"
                            : "暂无含笔记的课堂"}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                    </button>
                    <button
                      type="button"
                      disabled={!generateSessionId || generatingCards}
                      onClick={() => void handleGenerateCards()}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-[12px] font-medium text-primary-on transition hover:bg-primary/90 disabled:opacity-50"
                    >
                      {generatingCards ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Layers className="h-3.5 w-3.5" />
                      )}
                      <span>生成闪卡</span>
                    </button>
                  </div>

                  <Dialog
                    open={genSessionPickerOpen}
                    onClose={() => setGenSessionPickerOpen(false)}
                    title="选择生成闪卡的课堂"
                    description="点击任意一条已整理笔记的课堂即可作为闪卡来源"
                    placement="bottom"
                    testId="review-session-picker-dialog"
                    footer={
                      <button
                        type="button"
                        onClick={() => setGenSessionPickerOpen(false)}
                        className="btn-ghost"
                      >
                        关闭
                      </button>
                    }
                  >
                    {noteSessions.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-fg-subtle">
                        还没有整理过笔记的课堂，请先在「课堂录音」中整理笔记。
                      </div>
                    ) : (
                      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                        {noteSessions.map((s) => {
                          const active = s.id === generateSessionId;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setGenerateSessionId(s.id);
                                setGenSessionPickerOpen(false);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition",
                                active
                                  ? "border-primary/40 bg-primary/8 text-primary"
                                  : "border-stroke/60 bg-surface hover:bg-surface-muted/70 text-fg",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-semibold">
                                  {s.courseName} · {s.title}
                                </p>
                                <p className="mt-0.5 text-[11px] text-fg-subtle">
                                  {s.noteBlockCount} 条笔记
                                </p>
                              </div>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </Dialog>
                </div>
              )}
            </section>

            {/* 下方精简作业列表 */}
            <section
              id="homework-section"
              className="liquid-glass-card p-5"
            >
              <div className="flex items-center justify-between border-b border-stroke/50 pb-3">
                <div className="flex items-center gap-2">
                  <h3 className="heading-section">
                    待交作业（{pendingHomework.length}）
                  </h3>
                </div>
                <Link
                  href="/homework"
                  className="inline-flex items-center gap-1 text-[12px] text-fg-subtle hover:text-fg"
                >
                  <span>查看全部</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {loadingHomework ? (
                <div className="flex items-center justify-center py-6 text-[12px] text-fg-subtle">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                  正在加载作业…
                </div>
              ) : pendingHomework.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-fg-subtle">
                  当前暂无待完成作业
                </div>
              ) : (
                <ul className="mt-3 divide-y divide-stroke/50">
                  {pendingHomework.slice(0, 5).map((hw) => (
                    <li key={hw.id} className="flex items-start gap-3 py-3">
                      <input
                        type="checkbox"
                        checked={hw.status === "done"}
                        onChange={() => void toggleHomework(hw)}
                        className="mt-1 h-4 w-4 rounded border-stroke text-primary focus:ring-primary/20"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] leading-relaxed text-fg">
                          {hw.promptMd || hw.title}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle font-mono">
                          {hw.courseName ? (
                            <span className="rounded bg-surface-muted px-1.5 py-0.5">
                              {hw.courseName}
                            </span>
                          ) : null}
                          {hw.atMs !== null && hw.atMs !== undefined ? (
                            <Link
                              href={buildSessionLink(hw.sessionId, {
                                t: Math.max(0, Math.round(hw.atMs)),
                              })}
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              <Volume2 className="h-3 w-3" />
                              <span>原声 {formatMs(hw.atMs)}</span>
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 个人薄弱点画像（汇总疑问/纠错/易忘闪卡/变式未过） */}
            <WeaknessProfileCard
              courses={courses.map((c) => ({
                id: c.id,
                name: c.name,
                code: null,
                term: null,
                description: null,
                createdAt: "",
              }))}
              initialCourseId={courseIdParam || "all"}
              refreshSignal={weaknessRefreshTick}
            />
          </div>
        ) : null}

        {/* ===================== 分段二：全部闪卡库 ===================== */}
        {activeSegment === "library" ? (
          <div className="space-y-4" data-testid="review-library-panel">
            <section className="liquid-glass-card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="heading-section">全部闪卡库（{allCards.length}）</h3>
                  <p className="text-[11.5px] text-fg-subtle">
                    浏览、搜索、新建或在线修改任意知识卡片
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={exportingAnki || allCards.length === 0}
                    onClick={() => void handleExportLibraryAnki()}
                    className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px] disabled:opacity-45"
                  >
                    {exportingAnki ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    <span>导出 Anki</span>
                  </button>
                  <button
                    type="button"
                    data-testid="review-library-create-btn"
                    onClick={() => setCreateCardOpen(true)}
                    className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1 rounded-full px-3.5 text-[12px] font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建闪卡</span>
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="search"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder="搜索闪卡问题、公式或答案要点…"
                  className="input-base h-10 w-full rounded-xl pl-9 pr-3 text-[13px]"
                />
              </div>

              {courses.length > 0 ? (
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setLibraryCourseId("all")}
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                      libraryCourseId === "all"
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    全部课程 ({allCards.length})
                  </button>
                  {courses.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setLibraryCourseId(c.id)}
                      className={cn(
                        "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                        libraryCourseId === c.id
                          ? "liquid-glass-primary"
                          : "liquid-glass-btn text-fg-muted hover:text-fg",
                      )}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>

            {loadingLibrary ? (
              <ReviewCardSkeleton />
            ) : filteredLibraryCards.length === 0 ? (
              <div className="liquid-glass-card rounded-2xl px-6 py-10 text-center">
                <Layers className="mx-auto h-8 w-8 text-primary/70" />
                <p className="mt-2 text-[14px] font-medium text-fg">当前筛选下暂无闪卡</p>
                <p className="mt-1 text-[12px] text-fg-subtle">
                  点击右上角「新建闪卡」手动添加，或切回「今日待背」从课堂笔记一键提炼
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {filteredLibraryCards.map((card) => {
                  const isFlipped = Boolean(libraryFlipped[card.id]);
                  const cname = courseNameMap.get(card.courseId) || "通用学习";
                  return (
                    <article
                      key={card.id}
                      data-testid="review-library-card"
                      className="liquid-glass-card flex flex-col justify-between p-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate rounded-full bg-surface-muted px-2.5 py-0.5 font-medium text-fg-muted">
                            {cname}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setLibraryFlipped((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                              }
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-fg-muted hover:bg-surface-muted hover:text-primary"
                            >
                              <RotateCw className="h-3 w-3" />
                              {isFlipped ? "看正面" : "看答案"}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditFlashcard(card)}
                              aria-label="编辑闪卡"
                              className="rounded-lg p-1.5 text-fg-subtle hover:bg-surface-muted hover:text-primary"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteCardTarget(card)}
                              aria-label="删除闪卡"
                              className="rounded-lg p-1.5 text-fg-subtle hover:bg-rose-500/10 hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLibraryFlipped((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                          }
                          className="mt-2.5 block min-h-[76px] w-full rounded-xl bg-surface-muted/45 p-3 text-left text-[13px] text-fg transition hover:bg-surface-muted/70"
                        >
                          <p className="mb-1 font-mono text-[10px] text-fg-subtle">
                            {isFlipped ? "背面 · 解析/答案" : "正面 · 核心问题"}
                          </p>
                          <KatexMarkdown content={isFlipped ? card.backMd : card.frontMd} compact />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* ===================== 分段三：推导答疑 ===================== */}
        {activeSegment === "qa" ? (
          <div className="flex flex-col space-y-4">
            {/* 顶部单选课程芯片（严格课程隔离，防跨课串味） */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[12px] scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedCourse("all")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 font-medium transition",
                  selectedCourse === "all"
                    ? "bg-primary text-primary-on"
                    : "border border-stroke bg-surface text-fg-subtle hover:text-fg",
                )}
              >
                全部课程
              </button>
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCourse(c.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 font-medium transition",
                    selectedCourse === c.id
                      ? "bg-primary text-primary-on"
                      : "border border-stroke bg-surface text-fg-subtle hover:text-fg",
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {/* 对话流 */}
            <div
              ref={chatScrollRef}
              className="min-h-[360px] max-h-[500px] overflow-y-auto rounded-2xl border border-stroke bg-surface p-4 space-y-4"
            >
              {chatMessages.length === 0 ? (
                <div className="py-12 text-center text-fg-subtle">
                  <Sparkles className="mx-auto h-8 w-8 text-primary/60" />
                  <p className="mt-2 text-[14px] font-medium text-fg">
                    智能课程问答与推导诊断
                  </p>
                  <p className="mt-1 text-[12px] max-w-sm mx-auto">
                    基于您的课堂录音原文、课件板书与笔记进行深度检索。支持公式推导与课后答疑。
                  </p>
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex flex-col",
                      msg.role === "user" ? "items-end" : "items-start",
                    )}
                  >
                    <div
                      className={cn(
                        "max-w-[88%] rounded-2xl px-4 py-3 text-[13px] leading-relaxed",
                        msg.role === "user"
                          ? "bg-primary text-primary-on"
                          : "border border-stroke bg-surface-muted/40 text-fg",
                      )}
                    >
                      {/* 可折叠思考过程 */}
                      {msg.thinking ? (
                        <details className="mb-2 rounded-lg border border-stroke/60 bg-surface/60 p-2 text-[11px] text-fg-subtle">
                          <summary className="cursor-pointer font-medium hover:text-fg">
                            思考与检索过程
                          </summary>
                          <div className="mt-1.5 font-mono text-[10px] text-fg-muted whitespace-pre-wrap">
                            {msg.thinking}
                          </div>
                        </details>
                      ) : null}

                      <KatexMarkdown content={msg.content} />

                      {/* 证据胶囊 [E1] */}
                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-stroke/40 pt-2 text-[11px]">
                          {msg.citations.map((c, idx) => (
                            <Link
                              key={c.evidenceLinkId || idx}
                              href={buildSessionLink(c.sessionId, {
                                noteId: c.noteBlockId,
                                t: c.audioStartMs
                                  ? Math.max(0, Math.round(c.audioStartMs))
                                  : undefined,
                              })}
                              className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 font-mono text-primary hover:underline shadow-2xs"
                            >
                              <span>[{c.label || `E${idx + 1}`}]</span>
                              <span className="truncate max-w-[120px]">
                                {c.sessionTitle}
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))
              )}

              {sendingQuery ? (
                <div className="flex items-center gap-2 text-[12px] text-fg-subtle">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  <span>AI 正在综合课堂切片与知识点推导解答…</span>
                </div>
              ) : null}
            </div>

            {/* 底部输入工具栏 */}
            <form onSubmit={handleSendQuery} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSocraticOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-stroke bg-surface px-3 text-[12px] font-medium text-fg-subtle hover:border-stroke-strong hover:text-fg"
                title="拍推导题获取苏格拉底提示"
              >
                <Camera className="h-4 w-4 text-primary" />
                <span>拍推导题</span>
              </button>

              <input
                type="text"
                value={inputQuery}
                onChange={(e) => setInputQuery(e.target.value)}
                placeholder="提问本课程概念、公式推导或课后习题…"
                className="h-10 flex-1 rounded-xl border border-stroke bg-surface px-3 text-[13px] text-fg outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/20"
              />

              <button
                type="submit"
                disabled={!inputQuery.trim() || sendingQuery}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-on transition hover:bg-primary/90 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        ) : null}
      </div>

      {/* 待复核抽屉 */}
      <ReviewQueueDrawer
        open={reviewDrawerOpen}
        onClose={() => setReviewDrawerOpen(false)}
        sessionId={reviewDrawerSessionId}
        sessions={sessions}
        onUpdated={() => {
          sessionsQuery.refetch?.();
        }}
      />

      {/* 新建闪卡弹窗 */}
      <Dialog
        open={createCardOpen}
        onClose={() => setCreateCardOpen(false)}
        title="新建记忆闪卡"
        description="保存后将立即加入今日复习与闪卡库"
        placement="bottom"
        testId="review-create-card-dialog"
        footer={
          <>
            <button type="button" onClick={() => setCreateCardOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={creatingCard || !createCardFront.trim() || !createCardBack.trim()}
              onClick={(e) => void handleCreateManualCard(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {creatingCard ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              保存闪卡
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => void handleCreateManualCard(e)}>
          <label className="block text-[12.5px] text-fg-muted">
            所属课程
            <select
              value={createCardCourseId}
              onChange={(e) => setCreateCardCourseId(e.target.value)}
              className="input-base mt-1"
            >
              <option value="">通用学习（不限课程）</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片正面（问题 / 定理名称）
            <input
              value={createCardFront}
              onChange={(e) => setCreateCardFront(e.target.value)}
              placeholder="输入正面问题或核心概念…"
              className="input-base mt-1"
            />
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片背面（完整推导 / 核心要点，支持 LaTeX）
            <textarea
              rows={3}
              value={createCardBack}
              onChange={(e) => setCreateCardBack(e.target.value)}
              placeholder="输入答案要点或公式…"
              className="input-base mt-1"
            />
          </label>
        </form>
      </Dialog>

      {/* 在线编辑闪卡弹窗 */}
      <Dialog
        open={editingCard !== null}
        onClose={() => setEditingCard(null)}
        title="编辑记忆闪卡"
        description="修改卡片正反面内容或公式，保留原有记忆间隔进度"
        placement="bottom"
        testId="review-edit-card-dialog"
        footer={
          <>
            <button type="button" onClick={() => setEditingCard(null)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={savingCardEdit || !editCardFront.trim() || !editCardBack.trim()}
              onClick={(e) => void handleSaveFlashcardEdit(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {savingCardEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              保存修改
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => void handleSaveFlashcardEdit(e)}>
          <label className="block text-[12.5px] text-fg-muted">
            卡片正面（问题 / 定理名称）
            <input
              value={editCardFront}
              onChange={(e) => setEditCardFront(e.target.value)}
              className="input-base mt-1"
            />
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            卡片背面（完整推导 / 核心要点，支持 LaTeX）
            <textarea
              rows={4}
              value={editCardBack}
              onChange={(e) => setEditCardBack(e.target.value)}
              className="input-base mt-1"
            />
          </label>
        </form>
      </Dialog>

      {/* 苏格拉底 3 级渐进推导诊断抽屉 */}
      <Dialog
        open={socraticOpen}
        onClose={() => setSocraticOpen(false)}
        placement="bottom"
        testId="socratic-drawer"
        title={
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>推导辅导 · 分步诊断</span>
          </span>
        }
      >
        <div className="space-y-3">
              {/* 图片预览与拍摄按钮 */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickSocraticPhoto(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stroke bg-surface px-3 py-2 text-[12px] font-medium text-fg hover:border-stroke-strong"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>拍照上传</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handlePickSocraticPhoto(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stroke bg-surface px-3 py-2 text-[12px] font-medium text-fg hover:border-stroke-strong"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>相册选择</span>
                </button>
                {socraticImage ? (
                  <button
                    type="button"
                    onClick={() => setSocraticImage(null)}
                    className="text-[11px] text-danger hover:underline ml-auto"
                  >
                    清除图片
                  </button>
                ) : null}
              </div>

              {socraticImage ? (
                <div className="relative overflow-hidden rounded-lg border border-stroke max-h-40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={socraticImage}
                    alt="推导原图"
                    className="w-full object-contain"
                  />
                </div>
              ) : null}

              {/* 推导步骤输入 */}
              <textarea
                value={socraticText}
                onChange={(e) => setSocraticText(e.target.value)}
                rows={3}
                placeholder="或直接输入推导步骤文本（支持 LaTeX 公式，如：E(s) = R(s) - C(s)）…"
                className="w-full rounded-xl border border-stroke bg-surface px-3 py-2 text-[13px] text-fg outline-none focus:border-stroke-strong focus:ring-1 focus:ring-primary/20"
              />

              {/* 3 级渐进提示等级切换 */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleSocraticDiagnose(1)}
                  className={cn(
                    "rounded-lg border py-2 text-[12px] font-medium transition text-center",
                    socraticLevel === 1 && socraticResult
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-stroke bg-surface text-fg-subtle hover:text-fg",
                  )}
                >
                  提示 1 (找漏洞)
                </button>
                <button
                  type="button"
                  onClick={() => void handleSocraticDiagnose(2)}
                  className={cn(
                    "rounded-lg border py-2 text-[12px] font-medium transition text-center",
                    socraticLevel === 2 && socraticResult
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-stroke bg-surface text-fg-subtle hover:text-fg",
                  )}
                >
                  提示 2 (推导思路)
                </button>
                <button
                  type="button"
                  onClick={() => void handleSocraticDiagnose(3)}
                  className={cn(
                    "rounded-lg border py-2 text-[12px] font-medium transition text-center",
                    socraticLevel === 3 && socraticResult
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-stroke bg-surface text-fg-subtle hover:text-fg",
                  )}
                >
                  完整解答
                </button>
              </div>

              {socraticLoading ? (
                <div className="flex items-center justify-center py-6 text-[12px] text-fg-subtle">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                  正在对推导步骤进行逻辑核对与漏洞诊断…
                </div>
              ) : null}

              {/* 诊断结果显示（开始变式检验后自动隐藏全部提示） */}
              {socraticResult ? (
                <div className="space-y-3">
                  {!socraticHintsHidden ? (
                    <div
                      data-testid="socratic-hints-box"
                      className="rounded-xl border border-stroke bg-surface-muted/30 p-4 space-y-2 text-[13px]"
                    >
                      {socraticResult.firstErrorStep ? (
                        <div className="flex items-center gap-2 text-danger font-medium text-[12px]">
                          <AlertTriangle className="h-4 w-4" />
                          <span>首个逻辑漏洞：{socraticResult.firstErrorStep}</span>
                        </div>
                      ) : null}

                      {socraticResult.explanationMd ? (
                        <div className="text-fg-subtle text-[12px] leading-relaxed">
                          {socraticResult.explanationMd}
                        </div>
                      ) : null}

                      <div className="border-t border-stroke/50 pt-2">
                        <span className="font-medium text-fg">
                          {socraticLevel === 3 ? "推导完整解答：" : `启发提示（级别 ${socraticLevel}）：`}
                        </span>
                        <div className="mt-1 text-fg">
                          <KatexMarkdown content={socraticResult.hintMd} />
                        </div>
                      </div>

                      {socraticResult.nextHintAvailable && socraticLevel < 3 ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleSocraticDiagnose((socraticLevel + 1) as 2 | 3)
                          }
                          className="mt-2 text-[12px] font-medium text-primary hover:underline"
                        >
                          需要进一步提示？点击获取下一级启发 →
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  <MasteryCheckCard
                    sourceProblemMd={socraticText.trim() || socraticResult.firstErrorStep || socraticResult.hintMd}
                    firstErrorStep={socraticResult.firstErrorStep}
                    courseId={selectedCourse !== "all" ? selectedCourse : courseIdParam}
                    onHintsHiddenChange={setSocraticHintsHidden}
                    onCompleted={() => {
                      setWeaknessRefreshTick((v) => v + 1);
                      void loadDueCards();
                    }}
                  />
                </div>
              ) : null}
        </div>
      </Dialog>

      <DeleteConfirmDialog
        open={deleteCardTarget !== null}
        onClose={() => setDeleteCardTarget(null)}
        importance="medium"
        title="删除当前复习闪卡？"
        description={
          deleteCardTarget
            ? `「${deleteCardTarget.frontMd.slice(0, 32)}…」将从闪卡仓库与每日复习队列中永久移除。`
            : undefined
        }
        onConfirm={async () => {
          if (!deleteCardTarget) return;
          await typedCall(`/flashcards/${encodeURIComponent(deleteCardTarget.id)}`, {
            method: "DELETE",
          });
          setCards((prev) => {
            const next = prev.filter((c) => c.id !== deleteCardTarget.id);
            setCardIndex((idx) => Math.min(idx, Math.max(0, next.length - 1)));
            setFlipped(false);
            return next;
          });
          setAllCards((prev) => prev.filter((c) => c.id !== deleteCardTarget.id));
          setNotice("闪卡已删除");
        }}
      />
    </AppShell>
  );
}

/** 页面组件：渲染复习页视图并管理页面交互状态。 */
export default function ReviewPage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-fg-muted">正在载入复习队列…</p>}>
      <ReviewContent />
    </Suspense>
  );
}
