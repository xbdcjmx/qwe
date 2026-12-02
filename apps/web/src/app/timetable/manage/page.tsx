"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  GraduationCap,
  ImagePlus,
  Loader2,
  QrCode,
  UserPlus,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { Dialog } from "@/components/ui/dialog";
import { exportTimetable } from "@/lib/export-service";
import { TimetableImagePreview } from "@/components/timetable-image-preview";
import {
  BellScheduleEditorModal,
  CourseFormModal,
  SemesterManageDrawer,
} from "@/components/timetable-modals";
import {
  addSemesterCourse,
  archiveSemester,
  createSemester,
  deleteSemester,
  errorMessage,
  fetchSemesterCourses,
  fetchSemesters,
  importSemesterCourses,
  importTimetableCsv,
  importTimetableIcs,
  parseWebViewImport,
  patchSemesterConfig,
  previewTimetableDocument,
  previewTimetableImage,
  restoreSemester,
} from "@/lib/api";
import { normalizeImageForVision, pickImageViaCapacitorCamera } from "@/lib/image-normalize";
import { isNativeApp } from "@/lib/native-capabilities";
import { syncRemindersAndWidget } from "@/lib/study-reminders";
import { calculateWeekStatus } from "@/lib/timetable-domain";
import type { TimetableImagePreview as ImagePreview } from "@scholarpulse/shared";
import type {
  CourseSource,
  NormalizedCourse,
  PeriodTime,
  Semester,
} from "@/lib/types";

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

/** UI 组件：渲染课表manageinner界面与交互。 */
function TimetableManageInner() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const paramSemesterId = searchParams.get("semesterId");

  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [activeSemester, setActiveSemester] = useState<Semester | null>(null);
  const [courseCount, setCourseCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [imageRecognizing, setImageRecognizing] = useState(false);

  const [courseModalMode, setCourseModalMode] = useState<CourseSource | null>(null);
  const [semesterDrawerOpen, setSemesterDrawerOpen] = useState(false);
  const [bellModalOpen, setBellModalOpen] = useState(false);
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
        const detail = await fetchSemesterCourses(picked.id);
        setActiveSemester(detail.semester);
        setCourseCount(detail.courses.length);
      } else {
        setActiveSemester(null);
        setCourseCount(0);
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

  const periodList = useMemo(
    () =>
      activeSemester?.sectionTimes?.length
        ? activeSemester.sectionTimes
        : DEFAULT_PERIODS,
    [activeSemester?.sectionTimes],
  );

  const weekStatus = useMemo(
    () =>
      calculateWeekStatus(
        activeSemester?.startDate ?? null,
        new Date(),
        activeSemester?.totalWeeks ?? 20,
      ),
    [activeSemester?.startDate, activeSemester?.totalWeeks],
  );

  const backHref = activeSemester
    ? `/timetable?semesterId=${encodeURIComponent(activeSemester.id)}`
    : "/timetable";
  const systemsUrl = activeSemester
    ? `/timetable/systems?semesterId=${encodeURIComponent(activeSemester.id)}`
    : "/timetable/systems";
  const startDateUrl = activeSemester
    ? `/timetable/start-date?semesterId=${encodeURIComponent(activeSemester.id)}`
    : "/timetable/start-date";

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

  const handleSubmitCourseForm = async (course: NormalizedCourse) => {
    setErrorMsg(null);
    try {
      const sem = await ensureSemesterExists();
      await addSemesterCourse(sem.id, course);
      router.push(`/timetable?semesterId=${encodeURIComponent(sem.id)}`);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleSelectSemester = async (semId: string) => {
    try {
      await patchSemesterConfig(semId, { isCurrent: true });
      setSemesterDrawerOpen(false);
      await loadData(semId);
      setNotice("已切换当前学期。");
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleCreateSemester = async (name: string, totalWeeks: number) => {
    try {
      const created = await createSemester({ name, totalWeeks, isCurrent: true });
      setSemesterDrawerOpen(false);
      await loadData(created.id);
      setNotice(`已创建并切换至学期「${created.name}」。`);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleDeleteSemester = async (semId: string) => {
    try {
      await deleteSemester(semId);
      await loadData(null);
      setNotice("已删除指定学期。");
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleArchiveSemester = async (semId: string) => {
    try {
      const res = await archiveSemester(semId);
      await loadData(null);
      void queryClient.invalidateQueries();
      setNotice(
        `已归档学期「${res.semesterName}」及 ${res.archivedCoursesCount} 门课程，可在「归档库」随时查看或还原。`,
      );
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleRestoreSemester = async (semId: string) => {
    try {
      const res = await restoreSemester(semId);
      await loadData(semId);
      void queryClient.invalidateQueries();
      setNotice(`已还原学期「${res.semesterName}」及 ${res.restoredCoursesCount} 门课程。`);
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
      setNotice("已保存自定义节次作息与学期总周数。");
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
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
      if (courseCount > 0) {
        setPendingOverwrite(nextPayload);
        return;
      }
      await executeDirectImport(nextPayload, false);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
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
        router.push(
          `/timetable?semesterId=${encodeURIComponent(sem.id)}&imported=1&count=${res.importedCount}&replaced=${replaceExisting ? Math.max(res.replacedCount, courseCount) : res.replacedCount}`,
        );
      } else if (payload.kind === "csv") {
        const res = await importTimetableCsv(payload.text, {
          replaceExisting,
          semesterId: activeSemester?.id,
        });
        void syncRemindersAndWidget().catch(() => {});
        setQuickImportOpen(false);
        setPendingOverwrite(null);
        router.push(
          activeSemester
            ? `/timetable?semesterId=${encodeURIComponent(activeSemester.id)}&imported=1&count=${res.importedCount}&replaced=${replaceExisting ? courseCount : 0}`
            : `/timetable?imported=1&count=${res.importedCount}&replaced=${replaceExisting ? courseCount : 0}`,
        );
      } else {
        const res = await importTimetableIcs(payload.text, {
          replaceExisting,
          semesterId: activeSemester?.id,
        });
        void syncRemindersAndWidget().catch(() => {});
        setQuickImportOpen(false);
        setPendingOverwrite(null);
        router.push(
          activeSemester
            ? `/timetable?semesterId=${encodeURIComponent(activeSemester.id)}&imported=1&count=${res.importedCount}&replaced=${replaceExisting ? courseCount : 0}`
            : `/timetable?imported=1&count=${res.importedCount}&replaced=${replaceExisting ? courseCount : 0}`,
        );
      }
    } catch (err) {
      const info = errorMessage(err);
      setErrorMsg(info.message);
      setErrorHint(info.hint ?? null);
    } finally {
      setOverwriteBusy(false);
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
        // 原生相册权限异常时自动降级到系统文件选择器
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
      if (courseCount > 0) {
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
      if (courseCount > 0) {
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

  const semesterDisplayName = activeSemester?.name || "尚未创建学期";

  return (
    <AppShell
      active="timetable"
      title="课表与学期管理"
      mobileBack={{ href: backHref, label: "课表" }}
      hideMobileNav={true}
    >
      <div className="page-focus space-y-5 py-2 pb-10" data-testid="timetable-manage-page">
        {notice ? (
          <div className="flex items-center justify-between rounded-2xl border border-success/30 bg-success/10 px-4 py-2.5 text-[13px] text-success">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-[12px] font-medium hover:underline">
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
        />
        {errorMsg && /模型|视觉|API\s*Key|识图/i.test(`${errorMsg} ${errorHint ?? ""}`) ? (
          <div className="flex items-center justify-between rounded-2xl border border-primary/25 bg-primary/8 px-4 py-2.5 text-[12.5px]">
            <span className="text-fg-muted">需要启用视觉大模型（如通义千问 Qwen-VL / GPT-4o / Claude / Gemini）</span>
            <Link href="/settings/models" className="shrink-0 font-semibold text-primary hover:underline">
              前往模型配置 →
            </Link>
          </div>
        ) : null}

        {imageRecognizing && !quickImportOpen ? (
          <div
            role="status"
            data-testid="timetable-image-recognizing"
            className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3 text-[13px] text-fg"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            <span>AI 正在识别课表截图，预计需要 5–15 秒，请稍候…</span>
          </div>
        ) : null}

        {/* 当前学期摘要卡 */}
        <section className="liquid-glass-card flex items-center justify-between gap-4 p-4 sm:p-5">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-fg-subtle">当前课表学期</p>
            <h2 className="heading-section mt-0.5 truncate">
              {loading ? "正在加载学期..." : semesterDisplayName}
            </h2>
            <p className="mt-1 text-[12.5px] text-fg-muted">
              {activeSemester
                ? `共 ${courseCount} 门排课 · ${activeSemester.totalWeeks} 周 · ${
                    activeSemester.isStartDateConfirmed ? weekStatus.label : "待设置开学日"
                  }`
                : "选择下方「教务系统导课」或「手动添课」快速建立本学期课表"}
            </p>
          </div>
          <Link
            href={backHref}
            className="liquid-glass-btn pressable shrink-0 rounded-full px-3.5 py-2 text-[13px] font-medium text-fg"
          >
            返回课表
          </Link>
        </section>

        {/* 分组一：课程导入与添加 */}
        <section className="space-y-2">
          <h3 className="px-1 text-[12.5px] font-semibold tracking-wide text-fg-subtle">
            课程导入与添加
          </h3>
          <div className="liquid-glass-card divide-y divide-stroke/55 overflow-hidden dark:divide-white/10">
            <Link
              href={systemsUrl}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <GraduationCap className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">教务系统导课</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  {activeSemester ? `导入至 ${activeSemester.name}` : "自动识别全国高校教务系统课表"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </Link>

            <button
              type="button"
              disabled={imageRecognizing}
              data-testid="timetable-manage-screenshot-btn"
              onClick={() => void handleScreenshotImportTrigger()}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50 disabled:opacity-60"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                {imageRecognizing ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin" />
                ) : (
                  <ImagePlus className="h-[18px] w-[18px]" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[15px] font-medium text-fg">
                    {imageRecognizing ? "正在识别课表截图…" : "截图 AI 导课"}
                  </span>
                  <span
                    data-testid="timetable-screenshot-ai-badge"
                    className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300"
                  >
                    需接入 AI 大模型
                  </span>
                </span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  需先在「设置 → 模型配置」接入视觉 AI 大模型，支持教务/WakeUp 截图或拍照识别
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>

            <button
              type="button"
              onClick={() => setCourseModalMode("manual")}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                <CalendarPlus className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">手动添课</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  自由录入课程名称、教室、教师与周次节次
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>

            <button
              type="button"
              onClick={() => setCourseModalMode("audit")}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
                <UserPlus className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">旁听蹭课</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  独立标记为旁听课程，重新导入教务课表时不会被覆盖
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>

            <button
              type="button"
              onClick={() => setQuickImportOpen(true)}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <QrCode className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">扫码 / 文件快速导课</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  支持分享口令、CSV、Word（.docx）、PDF 文字版、.ics 与截图 AI 识别
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>
          </div>
        </section>

        {/* 分组二：课表与学期管理 */}
        <section className="space-y-2">
          <h3 className="px-1 text-[12.5px] font-semibold tracking-wide text-fg-subtle">
            课表与学期管理
          </h3>
          <div className="liquid-glass-card divide-y divide-stroke/55 overflow-hidden dark:divide-white/10">
            <button
              type="button"
              onClick={() => setSemesterDrawerOpen(true)}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                <FolderKanban className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">切换 / 新建学期</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  当前：{semesterDisplayName}（共 {semesters.length} 个学期）
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>

            <Link
              href={startDateUrl}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
                <CalendarDays className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">开学第一天日期设置</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  {activeSemester?.startDate ? `已设为 ${activeSemester.startDate}` : "校准当前周次与日期显示"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </Link>

            <button
              type="button"
              onClick={() => setBellModalOpen(true)}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-500/10 text-slate-600 dark:text-slate-300">
                <Clock className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">节次作息与学期总周数</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  共 {periodList.length} 节课 · {activeSemester?.totalWeeks ?? 20} 周
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>

            <Link
              href="/archive"
              data-testid="timetable-manage-archive-link"
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Archive className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">学期归档库</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  一键收纳旧学期课程与笔记，不丢数据、保持新学期清爽
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </Link>

            <button
              type="button"
              onClick={async () => {
                const outcome = await exportTimetable();
                if (outcome.status === "error") {
                  setErrorMsg(outcome.message);
                } else if (outcome.status === "web" || outcome.status === "shared") {
                  setNotice("已导出标准 .ics 系统日历文件");
                }
              }}
              className="pressable flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <Download className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-fg">导出标准 .ics 系统日历</span>
                <span className="mt-0.5 block text-[12.5px] text-fg-subtle">
                  导入手机日历、Apple 日历或 Outlook 开启上课提醒
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
            </button>
          </div>
        </section>

        {/* Quick Import Sheet */}
        {quickImportOpen ? (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/30 backdrop-blur-[8px] sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="扫码与外部文件导课"
          >
            <div className="liquid-glass-sheet w-full max-w-md rounded-t-[26px] rounded-b-none p-5 sm:rounded-[26px]">
              <div className="flex items-center justify-between border-b border-stroke/55 pb-3">
                <h3 className="text-[16px] font-semibold text-fg">扫码 / 文件快速导课</h3>
                <button
                  type="button"
                  onClick={() => setQuickImportOpen(false)}
                  aria-label="关闭"
                  className="liquid-glass-btn rounded-full p-1.5 text-fg-muted hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-4 space-y-3">
                <textarea
                  rows={4}
                  value={shareText}
                  onChange={(e) => setShareText(e.target.value)}
                  placeholder="粘贴课程表分享 JSON 口令或 HTML 课表片段..."
                  className="input-base w-full font-mono text-[12.5px]"
                />
                <button
                  type="button"
                  disabled={!shareText.trim()}
                  onClick={() => void handleQuickShareImport()}
                  className="liquid-glass-primary pressable w-full rounded-xl py-2.5 text-[14px] font-semibold disabled:opacity-45"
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
                    className="space-y-1.5 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger"
                  >
                    <p className="font-medium">{errorMsg}</p>
                    {errorHint ? <p className="text-[11.5px] opacity-90">{errorHint}</p> : null}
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

                <div
                  data-testid="quick-import-ai-reminder"
                  className="rounded-xl border border-amber-300/60 bg-amber-50/85 px-3 py-2 text-[11.5px] leading-relaxed text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200"
                >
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

                <div className="grid grid-cols-2 gap-2 border-t border-stroke/55 pt-3">
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => void handleScreenshotImportTrigger()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[12px] disabled:opacity-50"
                  >
                    {imageRecognizing ? (
                      <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    ) : (
                      <ImagePlus className="h-4 w-4 text-primary" />
                    )}
                    <span className="font-medium">{imageRecognizing ? "识别中…" : "截图 AI 识别"}</span>
                    <span className="text-[10px] text-amber-700 dark:text-amber-300">需接入 AI 大模型</span>
                  </button>
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    data-testid="timetable-import-word-pdf-btn"
                    onClick={() => docInputRef.current?.click()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[12px] disabled:opacity-50"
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
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[12px] disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span className="font-medium">导入 CSV</span>
                    <span className="text-[10px] text-fg-subtle">表格 / WakeUp CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={imageRecognizing || docParsing}
                    onClick={() => icsInputRef.current?.click()}
                    className="btn-secondary flex flex-col items-center gap-1 py-2.5 text-[12px] disabled:opacity-50"
                  >
                    <Download className="h-4 w-4 text-amber-600" />
                    <span className="font-medium">导入 .ics</span>
                    <span className="text-[10px] text-fg-subtle">标准日历文件</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* 隐藏文件选择器始终挂载，确保页内「截图 AI 导课」按钮与弹窗均可触发 */}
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
          key={`${courseModalMode}-new`}
          isOpen={courseModalMode !== null}
          mode={courseModalMode || "manual"}
          initialCourse={null}
          totalWeeks={activeSemester?.totalWeeks ?? 20}
          maxSection={periodList.length}
          onClose={() => setCourseModalMode(null)}
          onSubmit={handleSubmitCourseForm}
        />

        {imagePreview ? (
          <TimetableImagePreview
            preview={imagePreview}
            title={previewTitle}
            semesterId={activeSemester?.id}
            existingCourseCount={courseCount}
            onClose={() => setImagePreview(null)}
            onImported={(importedCount, _skipped, replaced) => {
              setImagePreview(null);
              router.push(
                activeSemester
                  ? `/timetable?semesterId=${encodeURIComponent(activeSemester.id)}&imported=1&count=${importedCount}&replaced=${replaced ? courseCount : 0}`
                  : `/timetable?imported=1&count=${importedCount}&replaced=${replaced ? courseCount : 0}`,
              );
            }}
          />
        ) : null}

        <Dialog
          open={pendingOverwrite !== null}
          onClose={() => {
            if (!overwriteBusy) setPendingOverwrite(null);
          }}
          title="已有课程，是否覆盖原课表？"
          description={
            pendingOverwrite
              ? `当前学期已有 ${courseCount} 门排课。即将导入 ${pendingOverwrite.label}，请选择覆盖原有课表或追加合并。`
              : undefined
          }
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

/** 页面组件：渲染课表manage视图并管理页面交互状态。 */
export default function TimetableManagePage() {
  return (
    <Suspense
      fallback={<div className="p-6 text-center text-[13px] text-fg-subtle">正在加载课表管理...</div>}
    >
      <TimetableManageInner />
    </Suspense>
  );
}
