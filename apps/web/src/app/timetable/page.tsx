"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Loader2,
  Plus,
  RotateCw,
  Share2,
  X,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { Dialog } from "@/components/ui/dialog";
import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { exportTimetable } from "@/lib/export-service";
import {
  addSemesterCourse,
  archiveSemester,
  createSemester,
  deleteSemester,
  deleteSemesterCourse,
  deleteTimetableSlot,
  errorMessage,
  fetchSemesterCourses,
  fetchSemesters,
  fetchTimetableWeek,
  importSemesterCourses,
  importTimetableCsv,
  importTimetableIcs,
  parseWebViewImport,
  patchSemesterConfig,
  previewTimetableDocument,
  previewTimetableImage,
  restoreSemester,
  startAutopilot,
  updateSemesterCourse,
} from "@/lib/api";
import { normalizeImageForVision, pickImageViaCapacitorCamera } from "@/lib/image-normalize";
import { hapticTap } from "@/lib/haptics";
import { isNativeApp } from "@/lib/native-capabilities";
import { syncRemindersAndWidget } from "@/lib/study-reminders";
import { useAppNav } from "@/components/NavigationStackProvider";
import { TimetableImagePreview } from "@/components/timetable-image-preview";
import {
  BellScheduleEditorModal,
  ConflictClusterSheet,
  CourseFormModal,
  ImportResultModal,
  SemesterManageDrawer,
  SetupBanner,
} from "@/components/timetable-modals";
import type { CourseGridCluster, CourseWithWeekFlag } from "@/lib/timetable-domain";
import {
  buildCourseColorMap,
  calculateWeekStatus,
  getWeekDates,
  groupOverlappingCourses,
  normalizeCourseColorKey,
  resolvePastelCourseTheme,
} from "@/lib/timetable-domain";
import type { TimetableImagePreview as ImagePreview } from "@scholarpulse/shared";
import type {
  CourseSource,
  NormalizedCourse,
  PeriodTime,
  Semester,
  TimetableSlotOut,
} from "@/lib/types";

const ROW_HEIGHT_PX = 62;

const DEFAULT_PERIODS: PeriodTime[] = [
  { period: 1, startTime: "08:00", endTime: "08:45" },
  { period: 2, startTime: "08:55", endTime: "09:40" },
  { period: 3, startTime: "10:00", endTime: "10:45" },
  { period: 4, startTime: "10:55", endTime: "11:40" },
  { period: 5, startTime: "13:00", endTime: "13:45" },
  { period: 6, startTime: "13:55", endTime: "14:40" },
  { period: 7, startTime: "14:50", endTime: "15:35" },
  { period: 8, startTime: "15:45", endTime: "16:30" },
  { period: 9, startTime: "18:30", endTime: "19:15" },
  { period: 10, startTime: "19:25", endTime: "20:10" },
  { period: 11, startTime: "20:20", endTime: "21:05" },
  { period: 12, startTime: "21:15", endTime: "22:00" },
];

/** 处理课表节次outnormalized。 */
function slotOutToNormalized(slot: TimetableSlotOut): NormalizedCourse {
  const weeks =
    slot.weeks && slot.weeks.length > 0
      ? slot.weeks
      : Array.from(
          { length: Math.max(1, slot.endWeek - slot.startWeek + 1) },
          (_, i) => slot.startWeek + i,
        );
  return {
    id: slot.id,
    courseId: slot.courseId,
    courseHash: slot.courseHash || slot.id,
    name: slot.courseName,
    className: slot.className ?? null,
    teacher: slot.teacher ?? null,
    location: slot.location ?? null,
    dayOfWeek: slot.dayOfWeek,
    startSection: slot.startPeriod,
    endSection: slot.endPeriod,
    weeks,
    rawWeekText: slot.rawWeekText ?? `${slot.startWeek}-${slot.endWeek}周`,
    credits: slot.credits ?? null,
    color: slot.color || "",
    note: slot.note ?? null,
    source: slot.source || "jw_import",
  };
}

/** UI 组件：渲染课表页面inner界面与交互。 */
function TimetablePageInner() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const { navigateTo } = useAppNav();

  const paramSemesterId = searchParams.get("semesterId");
  const importedParam = searchParams.get("imported");
  const importedCountParam = Number(searchParams.get("count") || "0");
  const replacedCountParam = Number(searchParams.get("replaced") || "0");

  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [activeSemester, setActiveSemester] = useState<Semester | null>(null);
  const [courses, setCourses] = useState<NormalizedCourse[]>([]);
  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const [showNonCurrentWeeks, setShowNonCurrentWeeks] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [imageRecognizing, setImageRecognizing] = useState(false);
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(false);
  const [emptyHintDismissed, setEmptyHintDismissed] = useState(false);

  // Menus & Drawers
  const [weekDropdownOpen, setWeekDropdownOpen] = useState(false);
  const weekDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!weekDropdownOpen) return;
    pushDialog("timetable-week-popover", () => setWeekDropdownOpen(false), { inertAppRoot: false });
    const onPointerDown = (e: PointerEvent) => {
      if (weekDropdownRef.current && !weekDropdownRef.current.contains(e.target as Node)) {
        setWeekDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWeekDropdownOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      popDialog("timetable-week-popover");
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [weekDropdownOpen]);
  const [semesterDrawerOpen, setSemesterDrawerOpen] = useState(false);
  const [bellModalOpen, setBellModalOpen] = useState(false);

  // Course CRUD & Conflict Cluster
  const [courseModalMode, setCourseModalMode] = useState<CourseSource | null>(null);
  const [editingCourse, setEditingCourse] = useState<NormalizedCourse | null>(null);
  const [activeCluster, setActiveCluster] = useState<CourseGridCluster | null>(null);

  // Scan / Share / File Import Sheet + Screenshot AI preview
  const [quickImportOpen, setQuickImportOpen] = useState(false);
  const [shareText, setShareText] = useState("");
  const [imagePreview, setImagePreview] = useState<ImagePreview | null>(null);
  const [previewTitle, setPreviewTitle] = useState("核对截图识别结果");
  const [docParsing, setDocParsing] = useState(false);
  const [pendingOverwrite, setPendingOverwrite] = useState<{
    kind: "csv" | "ics" | "share";
    text: string;
    coursesToImport?: NormalizedCourse[];
    label: string;
  } | null>(null);
  const [overwriteBusy, setOverwriteBusy] = useState(false);

  // Left/Right swipe gesture for switching weeks
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swipeToast, setSwipeToast] = useState<string | null>(null);
  const swipeToastTimerRef = useRef<number | null>(null);
  const touchGestureRef = useRef<{
    startX: number;
    startY: number;
    axis: "x" | "y" | null;
    lastDx: number;
  } | null>(null);

  // Post-import modal
  const [importModalState, setImportModalState] = useState<{
    open: boolean;
    imported: number;
    replaced: number;
  }>({ open: false, imported: 0, replaced: 0 });

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const icsInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async (preferredSemesterId?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const semList = await fetchSemesters();
      setSemesters(semList);

      if (semList.length > 0) {
        const picked =
          (preferredSemesterId && semList.find((s) => s.id === preferredSemesterId)) ||
          semList.find((s) => s.isCurrent) ||
          semList[0];
        setActiveSemester(picked);

        const data = await fetchSemesterCourses(picked.id);
        setActiveSemester(data.semester);
        setCourses(data.courses);

        const status = calculateWeekStatus(
          data.semester.startDate,
          new Date(),
          data.semester.totalWeeks,
        );
        setSelectedWeek(status.currentWeek);
      } else {
        setActiveSemester(null);
        try {
          const legacy = await fetchTimetableWeek();
          if (legacy.slots.length > 0) {
            setCourses(legacy.slots.map(slotOutToNormalized));
            setSelectedWeek(legacy.selectedWeek || 1);
          } else {
            setCourses([]);
            setSelectedWeek(1);
          }
        } catch {
          setCourses([]);
        }
      }
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(paramSemesterId);
  }, [loadData, paramSemesterId]);

  useEffect(() => {
    if (importedParam === "1" && importedCountParam > 0) {
      setImportModalState({
        open: true,
        imported: importedCountParam,
        replaced: replacedCountParam,
      });
    }
  }, [importedParam, importedCountParam, replacedCountParam]);

  const weekStatus = useMemo(
    () =>
      calculateWeekStatus(
        activeSemester?.startDate ?? null,
        new Date(),
        activeSemester?.totalWeeks ?? 20,
      ),
    [activeSemester?.startDate, activeSemester?.totalWeeks],
  );

  const periodList = useMemo(
    () =>
      activeSemester?.sectionTimes?.length
        ? activeSemester.sectionTimes
        : DEFAULT_PERIODS,
    [activeSemester?.sectionTimes],
  );

  const calendarDays = useMemo(
    () => getWeekDates(activeSemester?.startDate ?? null, selectedWeek),
    [activeSemester?.startDate, selectedWeek],
  );

  const gridClusters = useMemo(
    () => groupOverlappingCourses(courses, selectedWeek, showNonCurrentWeeks),
    [courses, selectedWeek, showNonCurrentWeeks],
  );

  const courseThemeMap = useMemo(() => buildCourseColorMap(courses), [courses]);

  const ensureSemesterExists = async (): Promise<Semester> => {
    if (activeSemester) return activeSemester;
    const now = new Date();
    const semName = `${now.getFullYear()}-${now.getFullYear() + 1} 第${now.getMonth() >= 7 ? 1 : 2}学期`;
    const created = await createSemester({
      name: semName,
      totalWeeks: 20,
      isCurrent: true,
    });
    setActiveSemester(created);
    setSemesters((prev) => [created, ...prev]);
    return created;
  };

  const handleSelectSemester = async (semId: string) => {
    try {
      await patchSemesterConfig(semId, { isCurrent: true });
      setSemesterDrawerOpen(false);
      await loadData(semId);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleCreateSemester = async (name: string, totalWeeks: number) => {
    try {
      const created = await createSemester({ name, totalWeeks, isCurrent: true });
      setNotice(`已创建并切换至学期「${created.name}」。`);
      await loadData(created.id);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleDeleteSemester = async (semId: string) => {
    try {
      await deleteSemester(semId);
      setNotice("已删除指定学期。");
      await loadData(null);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleArchiveSemester = async (semId: string) => {
    try {
      const res = await archiveSemester(semId);
      setNotice(
        `已归档学期「${res.semesterName}」及 ${res.archivedCoursesCount} 门课程，可在「归档库」随时查看或还原。`,
      );
      void queryClient.invalidateQueries();
      await loadData(null);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleRestoreSemester = async (semId: string) => {
    try {
      const res = await restoreSemester(semId);
      setNotice(`已还原学期「${res.semesterName}」及 ${res.restoredCoursesCount} 门课程。`);
      void queryClient.invalidateQueries();
      await loadData(semId);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleSaveBellSchedule = async (nextPeriods: PeriodTime[], nextTotalWeeks: number) => {
    try {
      const sem = await ensureSemesterExists();
      const updated = await patchSemesterConfig(sem.id, {
        sectionTimes: nextPeriods,
        totalWeeks: nextTotalWeeks,
      });
      setActiveSemester(updated);
      setNotice("已保存自定义节次作息与学期周数。");
      void syncRemindersAndWidget().catch(() => {});
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleSubmitCourseForm = async (course: NormalizedCourse) => {
    setErrorMsg(null);
    try {
      const sem = await ensureSemesterExists();
      if (editingCourse?.id) {
        await updateSemesterCourse(sem.id, editingCourse.id, course);
        setNotice(`已更新课程「${course.name}」。`);
      } else {
        await addSemesterCourse(sem.id, course);
        setNotice(
          course.source === "audit"
            ? `已添加蹭课「${course.name}」。`
            : `已手动添加课程「${course.name}」。`,
        );
      }
      await loadData(sem.id);
      void syncRemindersAndWidget().catch(() => {});
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleDeleteCourse = async (course: NormalizedCourse) => {
    const mergedIds = (course as CourseWithWeekFlag).mergedIds;
    const idsToDelete =
      mergedIds && mergedIds.length > 0
        ? mergedIds
        : course.id
          ? [course.id]
          : [];
    if (idsToDelete.length === 0) return;
    setErrorMsg(null);
    try {
      for (const id of idsToDelete) {
        if (activeSemester) {
          await deleteSemesterCourse(activeSemester.id, id);
        } else {
          await deleteTimetableSlot(id);
        }
      }
      setActiveCluster(null);
      setNotice(`已删除课程「${course.name}」。`);
      await loadData(activeSemester?.id);
      void syncRemindersAndWidget().catch(() => {});
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleStartClass = async (course: NormalizedCourse) => {
    if (course.id) {
      try {
        const ctx = await startAutopilot({ slotId: course.id });
        setActiveCluster(null);
        navigateTo(`/capture?sessionId=${encodeURIComponent(ctx.session.id)}`);
        return;
      } catch {
        // Fallback cleanly
      }
    }
    setActiveCluster(null);
    navigateTo(
      `/capture?courseId=${encodeURIComponent(course.courseId || "")}&title=${encodeURIComponent(`${course.name} 第${selectedWeek}周`)}`,
    );
  };

  const executeDirectImport = async (
    payload: {
      kind: "csv" | "ics" | "share";
      text: string;
      coursesToImport?: NormalizedCourse[];
      label: string;
    },
    replaceExisting: boolean,
  ) => {
    setErrorMsg(null);
    setErrorHint(null);
    setOverwriteBusy(true);
    try {
      if (payload.kind === "share") {
        const sem = await ensureSemesterExists();
        const res = await importSemesterCourses(sem.id, {
          semesterId: sem.id,
          source: "qrcode",
          importMode: replaceExisting ? "overwrite_all" : "merge",
          courses: payload.coursesToImport ?? [],
        });
        setQuickImportOpen(false);
        setShareText("");
        setPendingOverwrite(null);
        setImportModalState({
          open: true,
          imported: res.importedCount,
          replaced: replaceExisting ? Math.max(res.replacedCount, courses.length) : res.replacedCount,
        });
        await loadData(sem.id);
      } else if (payload.kind === "csv") {
        const res = await importTimetableCsv(payload.text, {
          replaceExisting,
          semesterId: activeSemester?.id,
        });
        void syncRemindersAndWidget().catch(() => {});
        setQuickImportOpen(false);
        setPendingOverwrite(null);
        setNotice(
          replaceExisting
            ? `已覆盖原有课表，成功从 CSV 导入 ${res.importedCount} 节课程。`
            : `成功从 CSV 导入 ${res.importedCount} 节课程。`,
        );
        await loadData(activeSemester?.id);
      } else {
        const res = await importTimetableIcs(payload.text, {
          replaceExisting,
          semesterId: activeSemester?.id,
        });
        void syncRemindersAndWidget().catch(() => {});
        setQuickImportOpen(false);
        setPendingOverwrite(null);
        setNotice(
          replaceExisting
            ? `已覆盖原有课表，成功从 .ics 日历导入 ${res.importedCount} 节课程。`
            : `成功从 .ics 日历导入 ${res.importedCount} 节课程。`,
        );
        await loadData(activeSemester?.id);
      }
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      setOverwriteBusy(false);
    }
  };

  const handleQuickShareImport = async () => {
    if (!shareText.trim()) return;
    setErrorMsg(null);
    try {
      const trimmed = shareText.trim();
      let coursesToImport: NormalizedCourse[] = [];
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        const parsedJson = JSON.parse(trimmed);
        const list = Array.isArray(parsedJson)
          ? parsedJson
          : Array.isArray(parsedJson.courses)
            ? parsedJson.courses
            : [];
        if (list.length > 0 && typeof list[0]?.name === "string" && list[0]?.startSection) {
          coursesToImport = list;
        }
      }
      if (coursesToImport.length === 0) {
        const parsedRes = await parseWebViewImport({
          url: "about:blank",
          title: "分享码导课",
          systemType: "generic",
          domSnapshots: trimmed.includes("<")
            ? [{ frameUrl: "about:blank", frameId: "share", html: trimmed }]
            : [],
          interceptedApiPayloads:
            trimmed.startsWith("{") || trimmed.startsWith("[")
              ? [{ endpoint: "qr-share", responseJson: trimmed }]
              : [],
        });
        coursesToImport = parsedRes.courses;
      }
      if (coursesToImport.length === 0) {
        setErrorMsg("未识别出有效分享课表内容，请检查格式后重试。");
        return;
      }
      const nextPayload = {
        kind: "share" as const,
        text: trimmed,
        coursesToImport,
        label: `分享口令（${coursesToImport.length} 门排课）`,
      };
      if (courses.length > 0) {
        setPendingOverwrite(nextPayload);
        return;
      }
      await executeDirectImport(nextPayload, false);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const recognizeImageFile = async (rawFile: Blob) => {
    setErrorMsg(null);
    setErrorHint(null);
    setImageRecognizing(true);
    try {
      const normalized = await normalizeImageForVision(rawFile);
      const preview = await previewTimetableImage(normalized, activeSemester?.id);
      setPreviewTitle("核对截图识别结果");
      setQuickImportOpen(false);
      setImagePreview(preview);
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      setImageRecognizing(false);
    }
  };

  const handleScreenshotImportTrigger = async () => {
    if (imageRecognizing) return;
    if (isNativeApp()) {
      try {
        const picked = await pickImageViaCapacitorCamera();
        if (picked) {
          await recognizeImageFile(picked);
        }
        return;
      } catch {
        // 原生相册异常时回退到系统文件选择器
      }
    }
    imageInputRef.current?.click();
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await recognizeImageFile(file);
    } finally {
      e.target.value = "";
    }
  };

  const handleDocumentImportFile = async (file: File) => {
    setErrorMsg(null);
    setErrorHint(null);
    setDocParsing(true);
    try {
      const preview = await previewTimetableDocument(file, activeSemester?.id);
      setPreviewTitle("核对文档课表识别结果");
      setQuickImportOpen(false);
      setImagePreview(preview);
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      setDocParsing(false);
    }
  };

  const handleDocFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await handleDocumentImportFile(file);
    } finally {
      e.target.value = "";
    }
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".docx") || lower.endsWith(".doc") || lower.endsWith(".pdf")) {
      try {
        await handleDocumentImportFile(file);
      } finally {
        e.target.value = "";
      }
      return;
    }
    setErrorMsg(null);
    setErrorHint(null);
    try {
      const text = await file.text();
      const nextPayload = {
        kind: "csv" as const,
        text,
        label: `CSV 文件（${file.name}）`,
      };
      if (courses.length > 0) {
        setPendingOverwrite(nextPayload);
        return;
      }
      await executeDirectImport(nextPayload, false);
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      e.target.value = "";
    }
  };

  const handleIcsFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setErrorHint(null);
    try {
      const text = await file.text();
      const nextPayload = {
        kind: "ics" as const,
        text,
        label: `.ics 日历文件（${file.name}）`,
      };
      if (courses.length > 0) {
        setPendingOverwrite(nextPayload);
        return;
      }
      await executeDirectImport(nextPayload, false);
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      e.target.value = "";
    }
  };

  const totalWeeks = Math.max(1, activeSemester?.totalWeeks ?? 20);
  const stepWeek = useCallback(
    (delta: number) => {
      setSelectedWeek((prev) => {
        const next = Math.max(1, Math.min(totalWeeks, prev + delta));
        if (next === prev) return prev;
        hapticTap();
        setSwipeToast(`第 ${next} 周`);
        if (swipeToastTimerRef.current !== null) {
          window.clearTimeout(swipeToastTimerRef.current);
        }
        swipeToastTimerRef.current = window.setTimeout(() => {
          setSwipeToast(null);
        }, 900);
        return next;
      });
    },
    [totalWeeks],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        weekDropdownOpen ||
        semesterDrawerOpen ||
        bellModalOpen ||
        courseModalMode !== null ||
        activeCluster !== null ||
        quickImportOpen ||
        imagePreview !== null ||
        pendingOverwrite !== null
      ) {
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepWeek(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepWeek(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (swipeToastTimerRef.current !== null) {
        window.clearTimeout(swipeToastTimerRef.current);
      }
    };
  }, [
    activeCluster,
    bellModalOpen,
    courseModalMode,
    imagePreview,
    pendingOverwrite,
    quickImportOpen,
    semesterDrawerOpen,
    stepWeek,
    weekDropdownOpen,
  ]);

  const handleGridTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      touchGestureRef.current = null;
      setSwipeOffset(0);
      return;
    }
    touchGestureRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      axis: null,
      lastDx: 0,
    };
  };

  const handleGridTouchMove = (e: React.TouchEvent) => {
    const g = touchGestureRef.current;
    if (!g || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - g.startX;
    const dy = e.touches[0].clientY - g.startY;
    if (g.axis === null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      g.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
    }
    if (g.axis !== "x") return;
    g.lastDx = dx;
    const atBoundary =
      (dx > 0 && selectedWeek <= 1) || (dx < 0 && selectedWeek >= totalWeeks);
    const damped = atBoundary ? dx * 0.2 : dx * 0.45;
    setSwipeOffset(Math.max(-56, Math.min(56, damped)));
  };

  const handleGridTouchEnd = () => {
    const g = touchGestureRef.current;
    touchGestureRef.current = null;
    setSwipeOffset(0);
    if (!g || g.axis !== "x") return;
    if (g.lastDx <= -52) {
      stepWeek(1);
    } else if (g.lastDx >= 52) {
      stepWeek(-1);
    }
  };

  const totalHeightPx = periodList.length * ROW_HEIGHT_PX;
  const systemsUrl = activeSemester
    ? `/timetable/systems?semesterId=${encodeURIComponent(activeSemester.id)}`
    : "/timetable/systems";
  const manageUrl = activeSemester
    ? `/timetable/manage?semesterId=${encodeURIComponent(activeSemester.id)}`
    : "/timetable/manage";

  const semesterDisplayName = activeSemester?.name || "尚未创建学期";
  const isViewingDifferentWeek =
    weekStatus.state === "in_progress" && selectedWeek !== weekStatus.currentWeek;

  const headerWeekLabel =
    activeSemester == null
      ? "第 1 周"
      : !activeSemester.isStartDateConfirmed || weekStatus.state === "unconfigured"
        ? "未设置开学日"
        : isViewingDifferentWeek
          ? `第 ${selectedWeek} 周（非本周）`
          : weekStatus.label;

  return (
    <AppShell active="timetable" title="课表" hideHeader={true} hideDesktopHeader={true} hideMobileNav={false} fullBleed={true}>
      <div className="flex min-h-[100dvh] w-full flex-col bg-canvas">
        {/* 液态玻璃吸顶课表顶栏 */}
        <header className="liquid-glass sticky top-0 z-20 flex items-center justify-between border-b border-stroke/50 px-3 py-2 dark:border-white/10 sm:px-5">
          {/* Left: Minimalist Week Selector & Quick Prev/Next Arrows */}
          <div ref={weekDropdownRef} className="relative flex min-w-0 items-center gap-0.5">
            <button
              type="button"
              disabled={selectedWeek <= 1}
              onClick={() => stepWeek(-1)}
              aria-label="上一周"
              data-testid="timetable-prev-week-btn"
              className="pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted transition hover:bg-slate-100 hover:text-fg disabled:opacity-30 dark:hover:bg-white/10"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="min-w-0">
              <button
                type="button"
                onClick={() => setWeekDropdownOpen((v) => !v)}
                className="inline-flex max-w-full items-center gap-0.5 text-left"
                aria-label="选择或查看周次"
                data-testid="timetable-week-trigger"
              >
                <span className="truncate text-[15.5px] font-bold tracking-tight text-fg">
                  {headerWeekLabel}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" />
              </button>
              <button
                type="button"
                data-testid="timetable-semester-trigger"
                onClick={() => {
                  setWeekDropdownOpen(false);
                  setSemesterDrawerOpen(true);
                }}
                title="点击切换或管理学期"
                className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left text-[11px] leading-tight text-fg-subtle transition hover:text-primary"
              >
                <span className="truncate">{semesterDisplayName}</span>
                <span className="shrink-0 text-[10px] text-primary/80">切换</span>
              </button>
            </div>

            <button
              type="button"
              disabled={selectedWeek >= totalWeeks}
              onClick={() => stepWeek(1)}
              aria-label="下一周"
              data-testid="timetable-next-week-btn"
              className="pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted transition hover:bg-slate-100 hover:text-fg disabled:opacity-30 dark:hover:bg-white/10"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            {weekDropdownOpen ? (
              <div className="liquid-glass-popover absolute top-full left-0 z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-[20px] p-3 animate-in fade-in zoom-in-95 duration-150">
                  <div className="mb-2 flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-fg">切换查看周次</span>
                    {activeSemester ? (
                      <Link
                        href={`/timetable/start-date?semesterId=${encodeURIComponent(activeSemester.id)}`}
                        onClick={() => setWeekDropdownOpen(false)}
                        className="text-[#4B7BFF] hover:underline"
                      >
                        设置开学日
                      </Link>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {Array.from(
                      { length: activeSemester?.totalWeeks ?? 20 },
                      (_, i) => i + 1,
                    ).map((w) => {
                      const isCurrent = weekStatus.state === "in_progress" && w === weekStatus.currentWeek;
                      const active = w === selectedWeek;
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => {
                            setSelectedWeek(w);
                            setWeekDropdownOpen(false);
                          }}
                          className={`rounded-lg py-1.5 text-[12px] font-semibold transition ${
                            active
                              ? "liquid-glass-primary"
                              : isCurrent
                                ? "border border-emerald-400/50 bg-emerald-400/15 text-emerald-700 backdrop-blur-sm dark:text-emerald-300"
                                : "liquid-glass-btn text-fg-muted hover:text-fg"
                          }`}
                        >
                          {w}
                        </button>
                      );
                    })}
                  </div>
                </div>
            ) : null}
          </div>

          {/* Right: Flat Clean Action Icons matching target layout */}
          <div className="relative flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setQuickImportOpen(true)}
              className="pressable flex h-8 w-8 items-center justify-center rounded-lg text-fg transition hover:bg-slate-100 dark:hover:bg-white/10"
              title="截图识别 / 文件快速导课"
              aria-label="快速导课"
              data-testid="timetable-quick-import-button"
            >
              <ImagePlus className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              onClick={() => setBellModalOpen(true)}
              className="pressable flex h-8 w-8 items-center justify-center rounded-lg text-fg transition hover:bg-slate-100 dark:hover:bg-white/10"
              title="调整上课时间与作息"
              aria-label="调整上课时间"
              data-testid="timetable-bell-button"
            >
              <Clock className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              onClick={() => setShowNonCurrentWeeks((v) => !v)}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                showNonCurrentWeeks
                  ? "text-fg hover:bg-slate-100 dark:hover:bg-white/10"
                  : "text-fg-subtle hover:bg-slate-100 dark:hover:bg-white/10"
              }`}
              title={showNonCurrentWeeks ? "显示非本周课程（点击隐藏）" : "已隐藏非本周课程（点击显示）"}
              aria-label="显示或隐藏非本周课程"
            >
              <RotateCw className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              onClick={async () => {
                const outcome = await exportTimetable();
                if (outcome.status === "error") {
                  setErrorMsg(outcome.message);
                } else if (outcome.status === "web" || outcome.status === "shared") {
                  setNotice("已导出标准 .ics 课表日历文件");
                }
              }}
              className="pressable flex h-9 w-9 items-center justify-center rounded-lg text-fg transition hover:bg-surface-muted/70 dark:hover:bg-white/10"
              title="导出系统日历 (.ics)"
              aria-label="导出课表"
            >
              <Share2 className="h-[17px] w-[17px]" />
            </button>

            <Link
              href={manageUrl}
              className="liquid-glass-primary pressable ml-0.5 flex h-8 w-8 items-center justify-center rounded-lg"
              aria-label="进入课表与学期管理"
              data-testid="timetable-plus-button"
            >
              <Plus className="h-5 w-5" />
            </Link>
          </div>
        </header>

        {/* Compact Status Alerts (only shown on transient messages/errors) */}
        {notice ? (
          <div className="mx-2 mt-1.5 flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-1.5 text-[12px] text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 hover:underline dark:text-emerald-300">
              收起
            </button>
          </div>
        ) : null}
        <InlineErrorBanner
          message={errorMsg}
          hint={errorHint}
          onDismiss={() => {
            setErrorMsg(null);
            setErrorHint(null);
          }}
          className="mx-2 mt-1.5"
        />
        {imageRecognizing && !quickImportOpen ? (
          <div
            role="status"
            className="mx-2 mt-1.5 flex items-center gap-2.5 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2 text-[12.5px] text-fg"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            <span>AI 正在识别课表截图，预计需要 5–15 秒，请稍候…</span>
          </div>
        ) : null}

        {/* 7-Column Schedule Grid starts IMMEDIATELY below header (Supports horizontal swipe to switch week) */}
        <section
          data-testid="timetable-grid-section"
          onTouchStart={handleGridTouchStart}
          onTouchMove={handleGridTouchMove}
          onTouchEnd={handleGridTouchEnd}
          onTouchCancel={handleGridTouchEnd}
          className="relative w-full overflow-hidden bg-surface/80 touch-pan-y dark:bg-canvas"
        >
          {swipeToast ? (
            <div
              data-testid="timetable-swipe-toast"
              className="pointer-events-none fixed top-16 left-1/2 z-40 -translate-x-1/2 rounded-full bg-slate-900/85 px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 dark:bg-white/90 dark:text-slate-900"
            >
              {swipeToast}
            </div>
          ) : null}

          <div
            style={{
              transform: swipeOffset !== 0 ? `translateX(${swipeOffset}px)` : undefined,
              transition: swipeOffset === 0 ? "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)" : "none",
            }}
          >
          <div
            data-testid="timetable-date-header"
            className="grid grid-cols-[34px_repeat(7,minmax(0,1fr))] border-b border-stroke/55 bg-surface/90 py-1.5 text-center dark:border-white/10 dark:bg-surface/65"
          >
            <div className="flex flex-col items-center justify-center text-[11px] font-semibold text-fg-muted">
              <span>{calendarDays.month || new Date().getMonth() + 1}</span>
              <span>月</span>
            </div>
            {calendarDays.days.map((d) => (
              <div key={d.dayOfWeek} className="flex flex-col items-center justify-center gap-0.5">
                <span className="text-[11px] font-medium text-fg-subtle">{d.shortName}</span>
                {d.dateNum ? (
                  <span
                    className={`inline-flex min-w-[22px] items-center justify-center rounded-md px-1 py-0.5 text-[11px] font-semibold ${
                      d.isToday ? "bg-primary text-white" : "text-fg-muted"
                    }`}
                  >
                    {d.dateNum === 1 ? `${d.monthNum}/1` : d.dateNum}
                  </span>
                ) : (
                  <span className="text-[11px] text-fg-subtle/60">-</span>
                )}
              </div>
            ))}
          </div>

          <div
            className="grid grid-cols-[34px_repeat(7,minmax(0,1fr))] bg-transparent"
            style={{ height: totalHeightPx }}
          >
            {/* Period Axis (clickable to adjust class times) */}
            <div className="flex flex-col border-r border-stroke/55 bg-surface/75 dark:border-white/10 dark:bg-surface/40">
              {periodList.map((p) => (
                <button
                  key={p.period}
                  type="button"
                  onClick={() => setBellModalOpen(true)}
                  title="点击调整上课时间"
                  style={{ height: ROW_HEIGHT_PX }}
                  className="flex w-full cursor-pointer flex-col items-center justify-center border-b border-stroke/45 px-0.5 text-center transition hover:bg-surface-muted/60 dark:border-white/10 dark:hover:bg-white/10 last:border-b-0"
                >
                  <span className="text-[11px] font-semibold text-fg-muted">{p.period}</span>
                  <span className="text-[8.5px] leading-tight text-fg-subtle">{p.startTime}</span>
                  <span className="text-[8.5px] leading-tight text-fg-subtle/75">{p.endTime}</span>
                </button>
              ))}
            </div>

            {/* 7 Day Columns */}
            {[1, 2, 3, 4, 5, 6, 7].map((dayNum) => {
              const dayClusters = gridClusters.filter((c) => c.dayOfWeek === dayNum);
              return (
                <div
                  key={dayNum}
                  className="relative border-r border-slate-400/15 last:border-r-0"
                  style={{ height: totalHeightPx }}
                >
                  {periodList.map((p) => (
                    <div
                      key={p.period}
                      style={{ height: ROW_HEIGHT_PX }}
                      className="border-b border-dashed border-slate-400/15 last:border-b-0"
                    />
                  ))}

                  {dayClusters.map((cluster) => {
                    const topPx = (cluster.startSection - 1) * ROW_HEIGHT_PX + 1.5;
                    const spanRows = Math.max(1, cluster.endSection - cluster.startSection + 1);
                    const heightPx = spanRows * ROW_HEIGHT_PX - 3;
                    const primary = cluster.primary;
                    const isCurrent = primary.isCurrentWeek;
                    const pastel =
                      courseThemeMap.get(normalizeCourseColorKey(primary.name)) ??
                      resolvePastelCourseTheme(primary.color, primary.name);

                    return (
                      <button
                        key={`${primary.id || primary.courseHash}-${dayNum}-${cluster.startSection}`}
                        type="button"
                        onClick={() => setActiveCluster(cluster)}
                        style={
                          isCurrent
                            ? ({
                                top: topPx,
                                height: heightPx,
                                "--sp-c-bg": pastel.bg,
                                "--sp-c-top-bar": pastel.topBar,
                                "--sp-c-border": pastel.border,
                                "--sp-c-text": pastel.text,
                                "--sp-c-dark-bg": pastel.darkBg,
                                "--sp-c-dark-border": pastel.darkBorder,
                                "--sp-c-dark-text": pastel.darkText,
                              } as CSSProperties)
                            : { top: topPx, height: heightPx }
                        }
                        className={`absolute right-[1px] left-[1px] flex flex-col items-center justify-center overflow-hidden rounded-[6px] transition hover:brightness-[0.98] ${
                          isCurrent
                            ? `course-pastel-card px-[2px] pb-[2px] ${
                                cluster.conflictCount > 1
                                  ? heightPx >= 90
                                    ? "pt-[16px]"
                                    : "pt-[13px]"
                                  : "pt-[7px]"
                              }`
                            : "border border-slate-200/80 bg-[#EFF2F6]/92 text-[#727A88] dark:border-white/10 dark:bg-white/10 dark:text-slate-300"
                        }`}
                      >
                        {isCurrent && cluster.conflictCount > 1 ? (
                          <span
                            data-testid="timetable-conflict-badge"
                            className="pointer-events-none absolute top-[5px] right-[2px] z-10 inline-flex h-[12px] min-w-[12px] items-center justify-center rounded-[4px] px-[3px] text-[8px] leading-none font-bold"
                            style={{ backgroundColor: pastel.badgeBg, color: pastel.text }}
                          >
                            {cluster.conflictCount}
                          </span>
                        ) : null}

                        {!isCurrent ? (
                          <div className="relative flex w-full shrink-0 items-center justify-center bg-gradient-to-b from-[#B2B7C2] to-[#C6CBD4] px-1 py-[2px] dark:from-white/25 dark:to-white/15">
                            <span className="text-center text-[8px] leading-none font-semibold text-white">
                              非本周
                            </span>
                            {cluster.conflictCount > 1 ? (
                              <span
                                data-testid="timetable-conflict-badge"
                                className="absolute top-[1.5px] right-[2px] inline-flex h-[11px] min-w-[11px] items-center justify-center rounded-[3px] bg-sky-500/90 px-0.5 text-[7.5px] leading-none font-bold text-white"
                              >
                                {cluster.conflictCount}
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        <div
                          className={`flex w-full flex-1 flex-col items-center justify-between gap-1 overflow-hidden px-[3px] pb-[2px] ${
                            !isCurrent ? "pt-[2px]" : "pt-[1px]"
                          }`}
                        >
                          {/* 上部：课程名称垂直居中展示 */}
                          <div className="flex w-full flex-1 items-center justify-center overflow-hidden">
                            <div className="mx-auto w-[3.2em] max-w-full overflow-hidden text-left font-sans text-[9.5px] leading-[1.18] tracking-normal font-semibold break-words sm:w-full sm:px-0.5 sm:text-center">
                              <span
                                data-testid="timetable-course-label"
                                className={
                                  spanRows >= 3
                                    ? "line-clamp-4 block"
                                    : heightPx >= 95
                                      ? "line-clamp-3 block"
                                      : "line-clamp-2 block"
                                }
                              >
                                {primary.name}
                              </span>
                            </div>
                          </div>

                          {/* 下部：独立教室与教师信息区域（单节紧凑展示，多节完整展示） */}
                          {(primary.location || primary.teacher) && (spanRows >= 2 || heightPx >= 52) ? (
                            <div
                              data-testid="timetable-course-meta"
                              className={`w-full shrink-0 rounded-[5px] bg-white/55 px-[3px] text-center font-sans leading-[1.18] backdrop-blur-[2px] dark:bg-black/20 ${
                                spanRows === 1 ? "py-[1.5px] text-[8px]" : "py-[2.5px] text-[8.5px]"
                              }`}
                            >
                              {primary.location ? (
                                <p
                                  data-testid="timetable-course-location"
                                  className="truncate font-medium opacity-95"
                                  title={primary.location}
                                >
                                  {primary.location}
                                </p>
                              ) : null}
                              {primary.teacher && (spanRows >= 2 || !primary.location) ? (
                                <p
                                  data-testid="timetable-course-teacher"
                                  className="truncate text-[8px] opacity-80"
                                  title={primary.teacher}
                                >
                                  {primary.teacher}
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
          </div>
        </section>

        {/* Compact Floating Empty Hint Capsule at Bottom (ONLY when empty and not dismissed) */}
        {!loading && courses.length === 0 && !emptyHintDismissed ? (
          <div
            className="liquid-glass-pill fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md space-y-2.5 rounded-[22px] px-4 py-3 text-fg lg:bottom-6 lg:left-64"
            data-testid="timetable-empty-state"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-fg">当前暂无课程排课</p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                  支持全国高校教务一键导课、截图识别或手动添课
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmptyHintDismissed(true)}
                className="liquid-glass-btn pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-muted hover:text-fg"
                aria-label="收起提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Link
                href={systemsUrl}
                className="liquid-glass-primary pressable inline-flex min-h-[36px] items-center justify-center rounded-full px-3 text-[12px] font-semibold"
              >
                教务导课
              </Link>
              <button
                type="button"
                disabled={imageRecognizing}
                onClick={() => void handleScreenshotImportTrigger()}
                className="liquid-glass-btn pressable inline-flex min-h-[36px] items-center justify-center rounded-full px-2.5 text-[12px] font-medium text-fg disabled:opacity-50"
              >
                {imageRecognizing ? "识别中…" : "截图导课"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingCourse(null);
                  setCourseModalMode("manual");
                }}
                className="liquid-glass-btn pressable inline-flex min-h-[36px] items-center justify-center rounded-full px-2.5 text-[12px] font-medium text-fg"
              >
                手动添课
              </button>
            </div>
          </div>
        ) : null}

        {/* Dark Floating Setup Banner matching Screenshot 6 */}
        {!setupBannerDismissed && activeSemester && courses.length > 0 && !activeSemester.isStartDateConfirmed ? (
          <SetupBanner
            semesterId={activeSemester.id}
            semesterName={activeSemester.name}
            onDismiss={() => setSetupBannerDismissed(true)}
          />
        ) : null}

        {/* Sidebar drawer merged into top-right unified action menu */}

        {/* Quick Import / QR / CSV / Screenshot Sheet */}
        <Dialog
          open={quickImportOpen}
          onClose={() => setQuickImportOpen(false)}
          title="扫码 / 文件快速导课"
          placement="bottom"
          testId="timetable-quick-import-dialog"
        >
              <div className="space-y-3">
                <textarea
                  rows={4}
                  value={shareText}
                  onChange={(e) => setShareText(e.target.value)}
                  placeholder="粘贴课程表分享 JSON 口令或 HTML 课表片段..."
                  className="input-base w-full font-mono text-[12px]"
                />
                <button
                  type="button"
                  disabled={!shareText.trim()}
                  onClick={() => void handleQuickShareImport()}
                  className="liquid-glass-primary pressable w-full rounded-xl py-2.5 text-[13px] font-semibold disabled:opacity-45"
                >
                  识别分享口令并导入
                </button>

                {imageRecognizing || docParsing ? (
                  <div
                    role="status"
                    className="flex items-center gap-2.5 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-[12.5px] text-fg"
                  >
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                    <span>
                      {docParsing
                        ? "正在本地解析 Word / PDF 文字版课表，请稍候…"
                        : "AI 正在识别课表截图，请稍候 5–15 秒…"}
                    </span>
                  </div>
                ) : null}

                {errorMsg ? (
                  <div
                    role="alert"
                    className="space-y-1 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[12px] text-danger"
                  >
                    <p className="font-medium">{errorMsg}</p>
                    {errorHint ? <p className="text-[11px] opacity-90">{errorHint}</p> : null}
                    {/模型|视觉|API\s*Key|识图/i.test(`${errorMsg} ${errorHint ?? ""}`) ? (
                      <Link
                        href="/settings/models"
                        onClick={() => setQuickImportOpen(false)}
                        className="inline-block pt-0.5 font-semibold text-primary underline"
                      >
                        前往模型配置 →
                      </Link>
                    ) : null}
                  </div>
                ) : null}

                <div className="rounded-xl border border-amber-300/60 bg-amber-50/85 px-3 py-2 text-[11.5px] leading-relaxed text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200">
                  提示：「截图 AI 识别」需先在{" "}
                  <Link
                    href="/settings/models"
                    onClick={() => setQuickImportOpen(false)}
                    className="font-semibold underline"
                  >
                    设置 → 模型配置
                  </Link>{" "}
                  接入支持识图的 AI 大模型；CSV、Word（.docx）、PDF 文字版与 .ics 均支持本地免 Key 导入。
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-stroke/50 pt-3">
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => void handleScreenshotImportTrigger()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[11.5px] disabled:opacity-50"
                  >
                    {imageRecognizing ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#4B7BFF]" />
                    ) : (
                      <ImagePlus className="h-4 w-4 text-[#4B7BFF]" />
                    )}
                    <span className="font-medium">{imageRecognizing ? "识别中…" : "截图 AI 识别"}</span>
                    <span className="text-[10px] text-amber-700 dark:text-amber-300">需接入 AI 大模型</span>
                  </button>
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => docInputRef.current?.click()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[11.5px] disabled:opacity-50"
                  >
                    {docParsing ? (
                      <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                    ) : (
                      <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                    )}
                    <span className="font-medium">{docParsing ? "解析中…" : "Word / PDF 导入"}</span>
                    <span className="text-[10px] text-fg-subtle">.docx / PDF 文字版</span>
                  </button>
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => csvInputRef.current?.click()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[11.5px] disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span className="font-medium">导入 CSV</span>
                    <span className="text-[10px] text-fg-subtle">表格 / WakeUp CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => icsInputRef.current?.click()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[11.5px] disabled:opacity-50"
                  >
                    <Download className="h-4 w-4 text-amber-600" />
                    <span className="font-medium">导入 .ics</span>
                    <span className="text-[10px] text-fg-subtle">标准日历文件</span>
                  </button>
                </div>
              </div>
        </Dialog>

        {/* 隐藏文件选择器始终挂载，确保空态胶囊与快速导课弹窗均可触发 */}
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          data-testid="timetable-image-file-input"
          className="hidden"
          onChange={(e) => void handleImageFileChange(e)}
        />
        <input
          ref={docInputRef}
          type="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,application/pdf"
          data-testid="timetable-doc-file-input"
          className="hidden"
          onChange={(e) => void handleDocFileChange(e)}
        />
        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,text/csv,.docx,.pdf"
          className="hidden"
          onChange={(e) => void handleCsvFileChange(e)}
        />
        <input
          ref={icsInputRef}
          type="file"
          accept=".ics,text/calendar"
          className="hidden"
          onChange={(e) => void handleIcsFileChange(e)}
        />

        <SemesterManageDrawer
          isOpen={semesterDrawerOpen}
          semesters={semesters}
          activeSemesterId={activeSemester?.id ?? null}
          onClose={() => setSemesterDrawerOpen(false)}
          onSelectSemester={handleSelectSemester}
          onCreateSemester={handleCreateSemester}
          onDeleteSemester={handleDeleteSemester}
          onArchiveSemester={handleArchiveSemester}
          onRestoreSemester={handleRestoreSemester}
        />

        <BellScheduleEditorModal
          key={activeSemester?.id || "default-bell"}
          isOpen={bellModalOpen}
          periods={periodList}
          totalWeeks={activeSemester?.totalWeeks ?? 20}
          onClose={() => setBellModalOpen(false)}
          onSave={handleSaveBellSchedule}
        />

        <CourseFormModal
          key={`${courseModalMode}-${editingCourse?.id || "new"}`}
          isOpen={courseModalMode !== null}
          mode={courseModalMode || "manual"}
          initialCourse={editingCourse}
          totalWeeks={activeSemester?.totalWeeks ?? 20}
          maxSection={periodList.length}
          onClose={() => {
            setCourseModalMode(null);
            setEditingCourse(null);
          }}
          onSubmit={handleSubmitCourseForm}
        />

        <ConflictClusterSheet
          cluster={activeCluster}
          selectedWeek={selectedWeek}
          onClose={() => setActiveCluster(null)}
          onEditCourse={(course) => {
            setActiveCluster(null);
            setEditingCourse(course);
            setCourseModalMode(course.source ?? "manual");
          }}
          onDeleteCourse={handleDeleteCourse}
          onStartClass={handleStartClass}
        />

        <ImportResultModal
          isOpen={importModalState.open}
          importedCount={importModalState.imported}
          replacedCount={importModalState.replaced}
          semesterName={semesterDisplayName}
          onClose={() => {
            setImportModalState((s) => ({ ...s, open: false }));
            if (activeSemester) {
              router.replace(`/timetable?semesterId=${encodeURIComponent(activeSemester.id)}`);
            }
          }}
        />

        {imagePreview ? (
          <TimetableImagePreview
            preview={imagePreview}
            title={previewTitle}
            semesterId={activeSemester?.id}
            existingCourseCount={courses.length}
            onClose={() => setImagePreview(null)}
            onImported={(importedCount, _skipped, replaced) => {
              setImagePreview(null);
              setImportModalState({
                open: true,
                imported: importedCount,
                replaced: replaced ? courses.length : 0,
              });
              void loadData(activeSemester?.id);
            }}
          />
        ) : null}

        {/* 已有课程时，CSV / .ics / 分享口令导入前询问覆盖或追加 */}
        <Dialog
          open={pendingOverwrite !== null}
          onClose={() => {
            if (!overwriteBusy) setPendingOverwrite(null);
          }}
          title="已有课程，是否覆盖原课表？"
          description={
            pendingOverwrite
              ? `当前学期已有 ${courses.length} 门排课。即将导入 ${pendingOverwrite.label}，请选择覆盖原有课表或追加合并。`
              : undefined
          }
          testId="timetable-direct-overwrite-dialog"
          preventBackdropClose={overwriteBusy}
        >
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              disabled={overwriteBusy}
              onClick={() => pendingOverwrite && void executeDirectImport(pendingOverwrite, true)}
              className="pressable inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl bg-rose-600 px-4 text-[13.5px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
            >
              {overwriteBusy ? "正在导入…" : "覆盖原有课表（清空旧排课后导入）"}
            </button>
            <button
              type="button"
              disabled={overwriteBusy}
              onClick={() => pendingOverwrite && void executeDirectImport(pendingOverwrite, false)}
              className="liquid-glass-primary pressable inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl px-4 text-[13.5px] font-semibold disabled:opacity-50"
            >
              追加合并（保留原有课程）
            </button>
            <button
              type="button"
              disabled={overwriteBusy}
              onClick={() => setPendingOverwrite(null)}
              className="btn-ghost w-full"
            >
              取消
            </button>
          </div>
        </Dialog>
      </div>
    </AppShell>
  );
}

/** 页面组件：渲染课表视图并管理页面交互状态。 */
export default function TimetablePage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-[13px] text-slate-500">正在加载课程表...</div>}>
      <TimetablePageInner />
    </Suspense>
  );
}
