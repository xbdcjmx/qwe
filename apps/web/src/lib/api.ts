import type {
  AttachmentUploadOut,
  Course,
  CourseTermCreate,
  CourseTermOut,
  ReviewQueueOut,
  RegionAskRequest,
  RegionAskOut,
  DeviceHandoffUpdate,
  DeviceHandoffOut,
  CourseEvaluationOut,
  ApiRagAnswer,
  ApiSocraticAnswer,
  TimetableConfigOut,
  TimetableConfigUpdate,
  TimetableSlotCreate,
  TimetableSlotUpdate,
  TimetableSlotOut,
  TimetableWeekOut,
  TimetableCurrentOut,
  TimetableImportResultOut,
  TimetableHtmlImportRequest,
  AutopilotStartRequest,
  AutopilotContextOut,
  DoubtMarkerOut,
  NoteBlock,
  NormalizedCourse,
  CourseImportPayload,
  CourseImportResultOut,
  SchoolCreate,
  School,
  SchoolSystemCreate,
  SchoolSystemUpdate,
  SchoolSystem,
  ParserAdapter,
  SemesterCreate,
  SemesterConfigPatch,
  Semester,
  SemesterCoursesOut,
  WebViewCapturePayload,
  ImportParseResultOut,
  ImportFeedbackCreate,
  ImportFeedbackOut,
  ProvidersOverviewOut,
  ApiProviderConfigOut,
  ApiProviderUpsert,
  ApiProviderTestOut,
} from "./types";
import type { FlashcardOut, TimetableImagePreview } from "@scholarpulse/shared";

import { Capacitor } from "@capacitor/core";
import { getApiBase, readServerOverride } from "./server-connection";
import { authHeaders, getAuthSession } from "./auth-session";

const DEFAULT_PREFIX = process.env.NEXT_PUBLIC_API_PREFIX || "/api/v1";
const FALLBACK_PREFIX = "/api";

/** 获取WebSocket基础地址。 */
export function getWsBase(): string {
  const override = readServerOverride();
  if (override) return override.replace(/^http/, "ws");
  const configured = process.env.NEXT_PUBLIC_WS_BASE;
  if (configured) return configured.replace(/\/$/, "");
  const base = getApiBase();
  if (base) return base.replace(/^http/, "ws");
  if (typeof window !== "undefined") {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    return `${protocol}://${window.location.hostname}:8000`;
  }
  return "ws://127.0.0.1:8000";
}

export type ErrorCategory =
  | "auth"
  | "rate"
  | "media"
  | "citation"
  | "validation"
  | "network"
  | "server"
  | "unknown";

export interface ApiErrorView {
  errorCode: string;
  status: number;
  detail: string;
  requestId?: string;
  retryAfterSec?: number;
  category: ErrorCategory;
}

export interface TypedCallOptions extends RequestInit {
  requestId?: string;
  idempotencyKey?: string;
  allowPrefixFallback?: boolean;
  retryServerError?: boolean;
}

export interface TypedCallResponse<T> {
  data: T;
  status: number;
  headers: Headers;
  idempotentReplay: boolean;
}

let prefixCache: string | null = null;
let prefixLogged = false;

/** 判断是否idempotentreplayheader。 */
function isIdempotentReplayHeader(value: string | null): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

/** 处理currentprefix。 */
function currentPrefix(): string {
  if (prefixCache === null) prefixCache = DEFAULT_PREFIX;
  if (!prefixLogged && typeof console !== "undefined") {
    prefixLogged = true;
    console.debug(`[scholarpulse] API prefix preferred: ${prefixCache}`);
  }
  return prefixCache;
}

/** 规范化path。 */
function normalizePath(path: string): string {
  let value = path.startsWith("/") ? path : `/${path}`;
  if (value === "/api/v1") return "/";
  if (value.startsWith("/api/v1/")) value = value.slice("/api/v1".length);
  else if (value === "/api") return "/";
  else if (value.startsWith("/api/")) value = value.slice("/api".length);
  return value || "/";
}

/** 解析定位地址。 */
export function resolveUrl(path: string): string {
  const base = getApiBase();
  if (!path) return base;
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (path.startsWith("/media/")) return `${base}${path}`;
  return `${base}${currentPrefix()}${normalizePath(path)}`;
}

/** 生成申请id。 */
function generateRequestId(): string {
  const cryptoObject = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObject?.randomUUID) return cryptoObject.randomUUID();
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** 解析重试after。 */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/** 处理categorize错误。 */
export function categorizeError(errorCode: string, status: number): ErrorCategory {
  if (
    errorCode === "AI_PROVIDER_UNCONFIGURED" ||
    errorCode === "CONFIGURATION_REQUIRED" ||
    status === 401 ||
    status === 403
  ) {
    return "auth";
  }
  if (
    errorCode === "UPSTREAM_RATE_LIMITED" ||
    errorCode === "UPSTREAM_CIRCUIT_OPEN" ||
    status === 429
  ) {
    return "rate";
  }
  if (errorCode === "INVALID_MEDIA_FORMAT" || status === 415) return "media";
  if (errorCode === "CITATION_GROUNDING_FAILED" || errorCode === "EVIDENCE_INSUFFICIENT") {
    return "citation";
  }
  if (status === 422) return "validation";
  if (status === 0) return "network";
  if (status >= 500) return "server";
  return "unknown";
}

export interface ApiErrorExtras {
  view?: ApiErrorView;
  requestId?: string;
  retryAfterSec?: number;
  category?: ErrorCategory;
}

export class ApiError extends Error {
  readonly code: string;
  readonly hint?: string | null;
  readonly status: number;
  readonly view: ApiErrorView;
  readonly requestId?: string;
  readonly retryAfterSec?: number;
  readonly category: ErrorCategory;

  constructor(
    code: string,
    message: string,
    status = 500,
    hint?: string | null,
    extras: ApiErrorExtras = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.hint = hint;
    this.requestId = extras.requestId ?? extras.view?.requestId;
    this.retryAfterSec = extras.retryAfterSec ?? extras.view?.retryAfterSec;
    this.category =
      extras.category ?? extras.view?.category ?? categorizeError(code.toUpperCase(), status);
    this.view =
      extras.view ?? {
        errorCode: code,
        status,
        detail: message,
        requestId: this.requestId,
        retryAfterSec: this.retryAfterSec,
        category: this.category,
      };
  }

  get isConfiguration(): boolean {
    return (
      this.code === "configuration_required" ||
      this.view.errorCode === "AI_PROVIDER_UNCONFIGURED" ||
      this.view.errorCode === "CONFIGURATION_REQUIRED"
    );
  }
}

/** 处理后端接口错误。 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) {
    return new ApiError("APP_ERROR", error.message, 500);
  }
  return new ApiError("APP_ERROR", "未知错误", 500);
}

/** 解析problem。 */
export async function parseProblem(
  response: Response,
  requestId?: string,
): Promise<ApiError> {
  const headerRequestId = response.headers.get("X-Request-ID") || undefined;
  const retryAfterSec = parseRetryAfter(response.headers.get("Retry-After"));
  const contentType = response.headers.get("content-type") || "";
  const isProblem =
    contentType.includes("application/problem+json") || contentType.includes("problem+json");

  let text = "";
  try {
    text = await response.text();
  } catch {
    text = "";
  }

  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  let errorCode = "HTTP_ERROR";
  let detail = `HTTP ${response.status}`;
  let requestIdFromBody: string | undefined;

  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const nested = record.error;
    const legacy = nested && typeof nested === "object" ? (nested as Record<string, unknown>) : null;
    const topLevelCode = typeof record.errorCode === "string" ? record.errorCode : "";
    const legacyCode = typeof legacy?.code === "string" ? legacy.code : "";
    const plainCode = typeof record.code === "string" ? record.code : "";
    const rawCode = topLevelCode || legacyCode || plainCode;
    errorCode = rawCode.toUpperCase() || "HTTP_ERROR";
    const legacyDetail = typeof legacy?.message === "string" ? legacy.message : undefined;
    const rawDetail =
      (typeof record.detail === "string" ? record.detail : undefined) ??
      (typeof record.message === "string" ? record.message : undefined) ??
      legacyDetail ??
      (isProblem && typeof record.title === "string" ? record.title : undefined);
    if (rawDetail) detail = rawDetail;
    if (typeof record.requestId === "string") requestIdFromBody = record.requestId;
    const nestedRequest = legacy?.requestId;
    if (!requestIdFromBody && typeof nestedRequest === "string") {
      requestIdFromBody = nestedRequest;
    }
  }

  const resolvedRequestId = headerRequestId ?? requestIdFromBody ?? requestId;
  const category = categorizeError(errorCode, response.status);
  const view: ApiErrorView = {
    errorCode,
    status: response.status,
    detail,
    requestId: resolvedRequestId,
    retryAfterSec,
    category,
  };

  return new ApiError(errorCode, detail, response.status, undefined, {
    view,
    requestId: resolvedRequestId,
    retryAfterSec,
    category,
  });
}

const cooldowns = new Map<string, { until: number; error: ApiError }>();

/** 处理cooldown。 */
function coolDown(key: string, error: ApiError): void {
  const status = error.status;
  const isRate = error.category === "rate";
  if (!isRate && status < 500) return;
  const seconds =
    isRate
      ? error.view.errorCode === "UPSTREAM_CIRCUIT_OPEN"
        ? Math.max(error.retryAfterSec ?? 0, 60)
        : Math.max(error.retryAfterSec ?? 0, 1)
      : Math.max(error.retryAfterSec ?? 0, 1);
  if (seconds <= 0) return;
  cooldowns.set(key, { until: Date.now() + seconds * 1000, error });
}

/** 处理perform。 */
async function perform<T>(
  path: string,
  options: TypedCallOptions,
  allowFallback: boolean,
): Promise<TypedCallResponse<T>> {
  const { requestId, idempotencyKey, allowPrefixFallback: _ignored, retryServerError, ...init } = options;
  const method = (init.method || "GET").toUpperCase();
  const cooldownKey = `${method} ${path}`;
  const cached = cooldowns.get(cooldownKey);
  if (cached) {
    const canRetry = retryServerError && cached.error.category === "server" && cached.error.retryAfterSec === undefined;
    if (cached.until > Date.now() && !canRetry) throw cached.error;
    cooldowns.delete(cooldownKey);
  }

  const resolvedRequestId = requestId ?? generateRequestId();
  const url = resolveUrl(path);
  if (
    typeof window !== "undefined" &&
    Capacitor.isNativePlatform() &&
    !/^https?:\/\//i.test(url)
  ) {
    throw new ApiError(
      "CONFIGURATION_REQUIRED",
      "手机端尚未配置后端服务器地址，请在「我的 → 后端连接」中填写服务器地址并保存。",
      0,
      undefined,
      {
        view: {
          errorCode: "CONFIGURATION_REQUIRED",
          status: 0,
          detail: "手机端尚未配置后端服务器地址，请在「我的 → 后端连接」中填写服务器地址并保存。",
          requestId: resolvedRequestId,
          category: "auth",
        },
        category: "auth",
        requestId: resolvedRequestId,
      },
    );
  }
  const headers = authHeaders(init.headers, url);
  headers.set("X-Request-ID", resolvedRequestId);
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (
    init.body !== undefined &&
    init.body !== null &&
    !(init.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new ApiError(
      "NETWORK_UNREACHABLE",
      "无法连接后端服务。请确认服务已启动。",
      0,
      undefined,
      {
        view: {
          errorCode: "NETWORK_UNREACHABLE",
          status: 0,
          detail: "无法连接后端服务，请确认服务已在本机启动。",
          requestId: resolvedRequestId,
          category: "network",
        },
        category: "network",
        requestId: resolvedRequestId,
      },
    );
  }

  if (!response.ok) {
    const apiError = await parseProblem(response, resolvedRequestId);
    const readOnly = method === "GET" || method === "HEAD";
    const routeMissing = readOnly && isRouteLevel404Body(apiError);
    if (allowFallback && routeMissing && currentPrefix() !== FALLBACK_PREFIX) {
      const previous = currentPrefix();
      prefixCache = FALLBACK_PREFIX;
      try {
        return await perform<T>(path, { ...options, requestId: resolvedRequestId }, false);
      } catch (fallbackError) {
        prefixCache = previous;
        if (fallbackError instanceof ApiError) throw apiError;
        throw apiError;
      }
    }
    coolDown(cooldownKey, apiError);
    throw apiError;
  }

  cooldowns.delete(cooldownKey);

  if (response.status === 204) {
    return {
      data: undefined as T,
      status: response.status,
      headers: response.headers,
      idempotentReplay: isIdempotentReplayHeader(response.headers.get("X-Idempotent-Replay")),
    };
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  const text = await response.text();
  const trimmedText = text.trimStart();
  const looksLikeHtml =
    contentType.includes("text/html") ||
    trimmedText.startsWith("<!DOCTYPE") ||
    trimmedText.startsWith("<!doctype") ||
    /^<html[\s>]/i.test(trimmedText);
  if (looksLikeHtml) {
    throw new ApiError(
      "INVALID_API_RESPONSE",
      "未能连接到正确的后端接口（返回了网页内容），请核对「我的 → 后端连接」中的服务器地址。",
      502,
      undefined,
      {
        view: {
          errorCode: "INVALID_API_RESPONSE",
          status: 502,
          detail: "未能连接到正确的后端接口（返回了网页内容），请核对「我的 → 后端连接」中的服务器地址。",
          requestId: resolvedRequestId,
          category: "network",
        },
        category: "network",
        requestId: resolvedRequestId,
      },
    );
  }

  let data: T;
  if (!text) {
    data = undefined as T;
  } else {
    try {
      data = JSON.parse(text) as T;
    } catch {
      throw new ApiError(
        "INVALID_API_RESPONSE",
        "后端返回数据格式异常，请稍后重试或核对服务器地址。",
        502,
        undefined,
        {
          view: {
            errorCode: "INVALID_API_RESPONSE",
            status: 502,
            detail: "后端返回数据格式异常，请稍后重试或核对服务器地址。",
            requestId: resolvedRequestId,
            category: "server",
          },
          category: "server",
          requestId: resolvedRequestId,
        },
      );
    }
  }
  return {
    data,
    status: response.status,
    headers: response.headers,
    idempotentReplay: isIdempotentReplayHeader(response.headers.get("X-Idempotent-Replay")),
  };
}

/**
 * 前缀回退只适用于「路由本身不存在」，不能把实体 404 当成路由缺失：
 * - FastAPI 路由缺失固定返回 `{"detail":"Not Found"}`；
 * - 普通实体 404 的 detail 会包含业务对象名（如 "Session not found"）。
 * 写入请求永不因 404 回退重放，避免重复创建。
 */
function isRouteLevel404Body(error: ApiError): boolean {
  if (error.view.status !== 404) return false;
  const detail = error.view.detail.trim().toLowerCase().replace(/[。.]$/, "");
  return detail === "not found";
}

/** 处理typedcallraw。 */
export async function typedCallRaw<T>(
  path: string,
  options: TypedCallOptions = {},
): Promise<TypedCallResponse<T>> {
  const allowFallback = options.allowPrefixFallback ?? true;
  return perform<T>(path, options, allowFallback);
}

/** 处理typedcall。 */
export function typedCall<T>(
  path: string,
  options: TypedCallOptions = {},
): Promise<T> {
  return typedCallRaw<T>(path, options).then((result) => result.data);
}

/** 处理后端接口拉取。 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  return typedCall<T>(path, init);
}

/** 上传文件。 */
export async function uploadFile<T = unknown>(path: string, formData: FormData): Promise<T> {
  return typedCall<T>(path, {
    method: "POST",
    body: formData,
  });
}

/** 处理媒体资源地址。 */
export function mediaUrl(url?: string | null): string {
  if (!url) return "";
  if (/^(https?:|blob:|data:)/.test(url)) return url;
  const resolved = resolveUrl(url);
  const mediaToken = getAuthSession()?.mediaToken;
  if (!mediaToken || !url.startsWith("/media/")) return resolved;
  return `${resolved}${resolved.includes("?") ? "&" : "?"}mediaToken=${encodeURIComponent(mediaToken)}`;
}

/** 导出地址。 */
export function exportUrl(sessionId: string, format: "md" | "docx"): string {
  return resolveUrl(`/export/${sessionId}.${format}`);
}

/** 处理错误消息。 */
export function errorMessage(error: unknown): { message: string; hint?: string | null } {
  if (error instanceof ApiError) {
    return { message: error.view.detail, hint: error.hint };
  }
  if (error instanceof Error) {
    return { message: error.message };
  }
  return { message: "未知错误" };
}

// 课程学科术语库（反哺专业识别与笔记整理）
export async function fetchCourseTerms(courseId: string): Promise<CourseTermOut[]> {
  return typedCall<CourseTermOut[]>(`/courses/${courseId}/terms`);
}

/** 创建课程专业术语。 */
export async function createCourseTerm(courseId: string, data: CourseTermCreate): Promise<CourseTermOut> {
  return typedCall<CourseTermOut>(`/courses/${courseId}/terms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** 删除课程专业术语。 */
export async function deleteCourseTerm(courseId: string, termId: string): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(`/courses/${courseId}/terms/${termId}`, {
    method: "DELETE",
  });
}

// 一键待复核队列（聚合低置信度笔记/录音/板书与疑问）
export async function fetchReviewQueue(sessionId: string, threshold = 0.82): Promise<ReviewQueueOut> {
  return typedCall<ReviewQueueOut>(`/sessions/${sessionId}/review-queue?threshold=${threshold}`);
}

// 平板/手机圈选提问与公式追问
export async function askRegionQuestion(sessionId: string, data: RegionAskRequest): Promise<RegionAskOut> {
  return typedCall<RegionAskOut>(`/sessions/${sessionId}/region-ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// 多设备接续与状态快照
export async function fetchDeviceHandoff(userId?: string): Promise<DeviceHandoffOut> {
  return typedCall<DeviceHandoffOut>(userId ? `/sync/handoff?userId=${encodeURIComponent(userId)}` : "/sync/handoff");
}

/** 更新device跨端接力。 */
export async function updateDeviceHandoff(data: DeviceHandoffUpdate): Promise<DeviceHandoffOut> {
  return typedCall<DeviceHandoffOut>(`/sync/handoff`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// 具体学科实证量化报表
export async function fetchCourseEvaluation(courseId: string): Promise<CourseEvaluationOut> {
  return typedCall<CourseEvaluationOut>(`/analytics/course/${courseId}/evaluation`);
}

// 苏格拉底 3 级渐进推导辅导
export interface SocraticRequestData {
  derivation_text: string;
  image_base64?: string | null;
  mime_type?: string | null;
  hint_level?: number;
  note_block_id?: string | null;
}

/** 提问socratictutor。 */
export async function askSocraticTutor(data: SocraticRequestData): Promise<ApiSocraticAnswer> {
  return typedCall<ApiSocraticAnswer>("/tutor/socratic", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// 课程隔离可溯源 AI 问答
export async function askRagQuestion(
  question: string,
  courseId?: string,
  sessionId?: string,
): Promise<ApiRagAnswer> {
  return typedCall<ApiRagAnswer>("/rag/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      course_id: courseId || null,
      session_id: sessionId || null,
      top_k: 5,
    }),
  });
}

// ---------------------------------------------------------------------------
// 无广告周课表、此刻上课引擎与多渠道导入
// ---------------------------------------------------------------------------
export async function fetchTimetableConfig(): Promise<TimetableConfigOut> {
  return typedCall<TimetableConfigOut>("/timetable/config");
}

/** 更新课表配置。 */
export async function updateTimetableConfig(
  data: TimetableConfigUpdate,
): Promise<TimetableConfigOut> {
  return typedCall<TimetableConfigOut>("/timetable/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** 拉取课表week。 */
export async function fetchTimetableWeek(week?: number): Promise<TimetableWeekOut> {
  const query = week ? `?week=${week}` : "";
  return typedCall<TimetableWeekOut>(`/timetable/week${query}`);
}

/** 拉取课表current。 */
export async function fetchTimetableCurrent(): Promise<TimetableCurrentOut> {
  return typedCall<TimetableCurrentOut>("/timetable/current");
}

/** 创建课表课表节次。 */
export async function createTimetableSlot(
  data: TimetableSlotCreate,
): Promise<TimetableSlotOut> {
  return typedCall<TimetableSlotOut>("/timetable/slots", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** 更新课表课表节次。 */
export async function updateTimetableSlot(
  id: string,
  data: TimetableSlotUpdate,
): Promise<TimetableSlotOut> {
  return typedCall<TimetableSlotOut>(`/timetable/slots/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** 删除课表课表节次。 */
export async function deleteTimetableSlot(
  id: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(`/timetable/slots/${id}`, {
    method: "DELETE",
  });
}

/** 导入课表csv（支持可选覆盖已有课表与指定学期）。 */
export async function importTimetableCsv(
  csvText: string,
  options?: { replaceExisting?: boolean; semesterId?: string | null },
): Promise<TimetableImportResultOut> {
  const form = new FormData();
  form.append("file", new Blob([csvText], { type: "text/csv" }), "timetable.csv");
  if (options?.replaceExisting) form.append("replace_existing", "true");
  if (options?.semesterId) form.append("semester_id", options.semesterId);
  return uploadFile<TimetableImportResultOut>("/timetable/import/csv", form);
}

/** 导入课表ics（支持可选覆盖已有课表与指定学期）。 */
export async function importTimetableIcs(
  icsText: string,
  options?: { replaceExisting?: boolean; semesterId?: string | null },
): Promise<TimetableImportResultOut> {
  const form = new FormData();
  form.append("file", new Blob([icsText], { type: "text/calendar" }), "timetable.ics");
  if (options?.replaceExisting) form.append("replace_existing", "true");
  if (options?.semesterId) form.append("semester_id", options.semesterId);
  return uploadFile<TimetableImportResultOut>("/timetable/import/ics", form);
}

/** 上传课表截图进行 AI 识图预览（支持按目标学期去重与冲突检测）。 */
export function previewTimetableImage(
  blob: Blob,
  semesterId?: string | null,
): Promise<TimetableImagePreview> {
  const form = new FormData();
  const ext =
    blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  form.append("image", blob, `timetable.${ext}`);
  const query = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : "";
  return uploadFile<TimetableImagePreview>(`/timetable/import/image/preview${query}`, form);
}

/** 上传 Word（.docx）或 PDF 文字版课表进行本地解析预览（支持按目标学期去重与冲突检测）。 */
export function previewTimetableDocument(
  file: File,
  semesterId?: string | null,
): Promise<TimetableImagePreview> {
  const form = new FormData();
  form.append("file", file, file.name || "timetable.docx");
  const query = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : "";
  return uploadFile<TimetableImagePreview>(`/timetable/import/document/preview${query}`, form);
}

/** 确认导入课表截图/文档识别结果（支持指定学期及覆盖原有课表）。 */
export function confirmTimetableImage(
  slots: TimetableSlotCreate[],
  allowConflicts: boolean,
  semesterId?: string | null,
  replaceExisting = false,
): Promise<TimetableImportResultOut> {
  return typedCall<TimetableImportResultOut>("/timetable/import/image/confirm", {
    method: "POST",
    body: JSON.stringify({
      slots,
      allowConflicts,
      replaceExisting,
      ...(semesterId ? { semesterId } : {}),
    }),
  });
}

/** 创建AI助教闪卡。 */
export function createAgentFlashcard(data: {
  sourceId: string; courseId?: string | null; frontMd: string; backMd: string;
}): Promise<FlashcardOut> {
  return typedCall<FlashcardOut>("/flashcards/from-agent", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** 处理preview课表html。 */
export function previewTimetableHtml(data: TimetableHtmlImportRequest): Promise<TimetableImagePreview> {
  return typedCall<TimetableImagePreview>("/timetable/import/html/preview", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** 导入课表html。 */
export async function importTimetableHtml(
  data: TimetableHtmlImportRequest,
): Promise<TimetableImportResultOut> {
  return typedCall<TimetableImportResultOut>("/timetable/import/html", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** 启动一键沉浸上课。 */
export async function startAutopilot(
  payload: AutopilotStartRequest = {},
): Promise<AutopilotContextOut> {
  return typedCall<AutopilotContextOut>("/timetable/autopilot/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

/** 创建疑问点标记点。 */
export async function createDoubtMarker(
  sessionId: string,
  payload: { at_ms?: number; label?: string; note?: string },
): Promise<DoubtMarkerOut> {
  return typedCall<DoubtMarkerOut>(`/sessions/${sessionId}/doubt-marker`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

/** 创建快捷笔记。 */
export async function createQuickNote(
  sessionId: string,
  payload: { content: string; at_ms?: number },
): Promise<NoteBlock> {
  return typedCall<NoteBlock>(`/sessions/${sessionId}/quick-note`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: payload.content, atMs: payload.at_ms ?? 0 }),
  });
}

/** 上传AI助教附件。 */
export async function uploadAgentAttachment(
  file: File,
): Promise<AttachmentUploadOut> {
  const formData = new FormData();
  formData.append("file", file);
  return typedCall<AttachmentUploadOut>("/agent/attachments", {
    method: "POST",
    body: formData,
  });
}

/** 拉取课程列表。 */
export async function fetchCourses(): Promise<Course[]> {
  return typedCall<Course[]>("/courses");
}

// ---------------------------------------------------------------------------
// Academic Portal Discovery, Adapters, Multi-Semester & Import Pipeline
// ---------------------------------------------------------------------------
/** 拉取高校列表。 */
export async function fetchSchools(
  queryOrOpts?:
    | string
    | { q?: string; province?: string; lat?: number; lon?: number; limit?: number },
): Promise<School[]> {
  const params = new URLSearchParams();
  if (typeof queryOrOpts === "string") {
    if (queryOrOpts.trim()) params.set("q", queryOrOpts.trim());
  } else if (queryOrOpts) {
    if (queryOrOpts.q?.trim()) params.set("q", queryOrOpts.q.trim());
    if (queryOrOpts.province?.trim() && queryOrOpts.province !== "全部") {
      params.set("province", queryOrOpts.province.trim());
    }
    if (typeof queryOrOpts.lat === "number") params.set("lat", String(queryOrOpts.lat));
    if (typeof queryOrOpts.lon === "number") params.set("lon", String(queryOrOpts.lon));
    if (typeof queryOrOpts.limit === "number") params.set("limit", String(queryOrOpts.limit));
  }
  const qs = params.toString();
  return typedCall<School[]>(`/schools${qs ? `?${qs}` : ""}`);
}

/** 创建高校教务。 */
export async function createSchool(data: SchoolCreate): Promise<School> {
  return typedCall<School>("/schools", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** 拉取高校教务systems。 */
export async function fetchSchoolSystems(schoolId: string): Promise<SchoolSystem[]> {
  return typedCall<SchoolSystem[]>(`/schools/${encodeURIComponent(schoolId)}/systems`);
}

/** 创建高校教务system。 */
export async function createSchoolSystem(
  schoolId: string,
  data: SchoolSystemCreate,
): Promise<SchoolSystem> {
  return typedCall<SchoolSystem>(`/schools/${encodeURIComponent(schoolId)}/systems`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** 更新高校教务system。 */
export async function updateSchoolSystem(
  schoolId: string,
  systemId: string,
  data: SchoolSystemUpdate,
): Promise<SchoolSystem> {
  return typedCall<SchoolSystem>(
    `/schools/${encodeURIComponent(schoolId)}/systems/${encodeURIComponent(systemId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(data),
    },
  );
}

/** 删除高校教务system。 */
export async function deleteSchoolSystem(
  schoolId: string,
  systemId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/schools/${encodeURIComponent(schoolId)}/systems/${encodeURIComponent(systemId)}`,
    { method: "DELETE" },
  );
}

/** 拉取adapters。 */
export async function fetchAdapters(systemType?: string): Promise<ParserAdapter[]> {
  const qs = systemType?.trim() ? `?system_type=${encodeURIComponent(systemType.trim())}` : "";
  return typedCall<ParserAdapter[]>(`/adapters${qs}`);
}

/** 拉取adapterid。 */
export async function fetchAdapterById(adapterId: string): Promise<ParserAdapter> {
  return typedCall<ParserAdapter>(`/adapters/${encodeURIComponent(adapterId)}`);
}

/** 拉取学期列表。 */
export async function fetchSemesters(): Promise<Semester[]> {
  return typedCall<Semester[]>("/semesters");
}

/** 创建学期。 */
export async function createSemester(data: SemesterCreate): Promise<Semester> {
  return typedCall<Semester>("/semesters", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** 拉取学期id。 */
export async function fetchSemesterById(semesterId: string): Promise<Semester> {
  return typedCall<Semester>(`/semesters/${encodeURIComponent(semesterId)}`);
}

/** 局部更新学期配置。 */
export async function patchSemesterConfig(
  semesterId: string,
  data: SemesterConfigPatch,
): Promise<Semester> {
  return typedCall<Semester>(`/semesters/${encodeURIComponent(semesterId)}/config`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

/** 删除学期。 */
export async function deleteSemester(semesterId: string): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/semesters/${encodeURIComponent(semesterId)}`,
    { method: "DELETE" },
  );
}

/** 拉取学期课程列表。 */
export async function fetchSemesterCourses(semesterId: string): Promise<SemesterCoursesOut> {
  return typedCall<SemesterCoursesOut>(
    `/semesters/${encodeURIComponent(semesterId)}/courses`,
  );
}

/** 新增学期课程。 */
export async function addSemesterCourse(
  semesterId: string,
  data: NormalizedCourse,
): Promise<NormalizedCourse> {
  return typedCall<NormalizedCourse>(
    `/semesters/${encodeURIComponent(semesterId)}/courses`,
    {
      method: "POST",
      body: JSON.stringify(data),
    },
  );
}

/** 更新学期课程。 */
export async function updateSemesterCourse(
  semesterId: string,
  slotId: string,
  data: NormalizedCourse,
): Promise<NormalizedCourse> {
  return typedCall<NormalizedCourse>(
    `/semesters/${encodeURIComponent(semesterId)}/courses/${encodeURIComponent(slotId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(data),
    },
  );
}

/** 删除学期课程。 */
export async function deleteSemesterCourse(
  semesterId: string,
  slotId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/semesters/${encodeURIComponent(semesterId)}/courses/${encodeURIComponent(slotId)}`,
    { method: "DELETE" },
  );
}

/** 导入学期课程列表。 */
export async function importSemesterCourses(
  semesterId: string,
  payload: CourseImportPayload,
): Promise<CourseImportResultOut> {
  return typedCall<CourseImportResultOut>(
    `/semesters/${encodeURIComponent(semesterId)}/courses/import`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

/** 解析webview导入。 */
export async function parseWebViewImport(
  payload: WebViewCapturePayload,
): Promise<ImportParseResultOut> {
  return typedCall<ImportParseResultOut>("/import/parse", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 处理submit导入feedback。 */
export async function submitImportFeedback(
  payload: ImportFeedbackCreate,
): Promise<ImportFeedbackOut> {
  return typedCall<ImportFeedbackOut>("/feedback/url-error", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 拉取全局提供器overview。 */
export async function fetchProvidersOverview(): Promise<ProvidersOverviewOut> {
  return typedCall<ProvidersOverviewOut>("/settings/providers");
}

/** 处理upsert后端接口上下文提供器。 */
export async function upsertApiProvider(
  payload: ApiProviderUpsert,
): Promise<ApiProviderConfigOut> {
  if (payload.id) {
    return typedCall<ApiProviderConfigOut>(
      `/settings/providers/${encodeURIComponent(payload.id)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  }
  return typedCall<ApiProviderConfigOut>("/settings/providers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 删除后端接口上下文提供器。 */
export async function deleteApiProvider(
  providerId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/settings/providers/${encodeURIComponent(providerId)}`,
    { method: "DELETE" },
  );
}

/** 测试连通性后端接口上下文提供器。 */
export async function testApiProvider(
  providerId: string,
): Promise<ApiProviderTestOut> {
  return typedCall<ApiProviderTestOut>(
    `/settings/providers/${encodeURIComponent(providerId)}/test`,
    { method: "POST" },
  );
}

// ---------------------------------------------------------------------------
// Active Learning: Mastery Check, Weakness Profile, Courseware Align/Diff,
// Cross-Course Topics, and Formula-Safe Bilingual Reader
// ---------------------------------------------------------------------------
import type {
  BilingualTranslateOut,
  CoursewareAlignOut,
  CoursewareDiffOut,
  CoursewareVersionUploadOut,
  MasteryCheckOut,
  StudyTopicCandidatesOut,
  StudyTopicDetailOut,
  StudyTopicItemOut,
  StudyTopicOut,
  TermDefineOut,
  TopicItemType,
  TopicKind,
  WeaknessProfileOut,
} from "./types";

/** 生成掌握度检验variant。 */
export async function generateMasteryVariant(payload: {
  sourceProblemMd: string;
  firstErrorStep?: string | null;
  conceptLabel?: string | null;
  courseId?: string | null;
  sessionId?: string | null;
  noteBlockId?: string | null;
}): Promise<MasteryCheckOut> {
  return typedCall<MasteryCheckOut>("/tutor/mastery/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 处理submit掌握度检验variant。 */
export async function submitMasteryVariant(
  checkId: string,
  payload: { studentAnswerMd: string; createFlashcardOnFail?: boolean },
): Promise<MasteryCheckOut> {
  return typedCall<MasteryCheckOut>(
    `/tutor/mastery/${encodeURIComponent(checkId)}/submit`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

/** 拉取掌握度检验history。 */
export async function fetchMasteryHistory(courseId?: string): Promise<MasteryCheckOut[]> {
  const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
  return typedCall<MasteryCheckOut[]>(`/tutor/mastery/history${qs}`);
}

/** 拉取薄弱点个人资料。 */
export async function fetchWeaknessProfile(courseId?: string): Promise<WeaknessProfileOut> {
  const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
  return typedCall<WeaknessProfileOut>(`/analytics/weakness-profile${qs}`);
}

/** 处理align课件课堂实录。 */
export async function alignCoursewareWithSession(
  coursewareId: string,
  sessionId?: string | null,
): Promise<CoursewareAlignOut> {
  return typedCall<CoursewareAlignOut>(
    `/courseware/${encodeURIComponent(coursewareId)}/align-session`,
    {
      method: "POST",
      body: JSON.stringify({ sessionId: sessionId || null }),
    },
  );
}

/** 上传课件newversion。 */
export async function uploadCoursewareNewVersion(
  coursewareId: string,
  file: File,
  title?: string,
): Promise<CoursewareVersionUploadOut> {
  const form = new FormData();
  form.append("file", file);
  if (title?.trim()) form.append("title", title.trim());
  return typedCall<CoursewareVersionUploadOut>(
    `/courseware/${encodeURIComponent(coursewareId)}/versions`,
    {
      method: "POST",
      body: form,
    },
  );
}

/** 拉取课件diff。 */
export async function fetchCoursewareDiff(
  coursewareId: string,
  compareWithId?: string | null,
): Promise<CoursewareDiffOut> {
  const qs = compareWithId ? `?compareWith=${encodeURIComponent(compareWithId)}` : "";
  return typedCall<CoursewareDiffOut>(
    `/courseware/${encodeURIComponent(coursewareId)}/diff${qs}`,
  );
}

/** 拉取study复习专题列表。 */
export async function fetchStudyTopics(kind?: TopicKind): Promise<StudyTopicOut[]> {
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : "";
  return typedCall<StudyTopicOut[]>(`/topics${qs}`);
}

/** 创建study复习专题。 */
export async function createStudyTopic(payload: {
  title: string;
  kind?: TopicKind;
  description?: string;
  color?: string;
}): Promise<StudyTopicDetailOut> {
  return typedCall<StudyTopicDetailOut>("/topics", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 拉取study复习专题detail。 */
export async function fetchStudyTopicDetail(topicId: string): Promise<StudyTopicDetailOut> {
  return typedCall<StudyTopicDetailOut>(`/topics/${encodeURIComponent(topicId)}`);
}

/** 更新study复习专题。 */
export async function updateStudyTopic(
  topicId: string,
  payload: { title?: string; kind?: TopicKind; description?: string; color?: string },
): Promise<StudyTopicDetailOut> {
  return typedCall<StudyTopicDetailOut>(`/topics/${encodeURIComponent(topicId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

/** 删除study复习专题。 */
export async function deleteStudyTopic(topicId: string): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(`/topics/${encodeURIComponent(topicId)}`, {
    method: "DELETE",
  });
}

/** 新增study复习专题item。 */
export async function addStudyTopicItem(
  topicId: string,
  payload: { itemType: TopicItemType; itemId: string; title?: string; snippet?: string; pinned?: boolean },
): Promise<StudyTopicItemOut> {
  return typedCall<StudyTopicItemOut>(`/topics/${encodeURIComponent(topicId)}/items`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 移除study复习专题item。 */
export async function removeStudyTopicItem(
  topicId: string,
  topicItemId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/topics/${encodeURIComponent(topicId)}/items/${encodeURIComponent(topicItemId)}`,
    { method: "DELETE" },
  );
}

/** 拉取study复习专题candidates。 */
export async function fetchStudyTopicCandidates(): Promise<StudyTopicCandidatesOut> {
  return typedCall<StudyTopicCandidatesOut>("/topics/candidates");
}

/** 处理translate双语阅读。 */
export async function translateBilingual(payload: {
  markdown?: string;
  blocks?: string[];
  courseName?: string | null;
  targetLang?: "zh" | "en" | "auto";
}): Promise<BilingualTranslateOut> {
  return typedCall<BilingualTranslateOut>("/bilingual/translate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 处理defineacademic专业术语。 */
export async function defineAcademicTerm(payload: {
  term: string;
  contextSentence?: string | null;
  courseId?: string | null;
  courseName?: string | null;
}): Promise<TermDefineOut> {
  return typedCall<TermDefineOut>("/bilingual/define-term", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// Group Meeting Share Collaboration & Multi-Source Evidence Reports
// ---------------------------------------------------------------------------
import type {
  MeetingActionItemOut,
  MeetingCollabOut,
  MeetingCommentOut,
  MultiReportOut,
  MultiReportSummaryOut,
  PublicMeetingShareOut,
  ReportSourcesOut,
  ReportType,
} from "./types";

/** 拉取小组会议collab。 */
export async function fetchMeetingCollab(sessionId: string): Promise<MeetingCollabOut> {
  return typedCall<MeetingCollabOut>(`/meetings/${encodeURIComponent(sessionId)}/collab`);
}

/** 处理enable小组会议分享导入。 */
export async function enableMeetingShare(
  sessionId: string,
  payload: { titleOverride?: string; allowActionToggle?: boolean; allowComments?: boolean } = {},
): Promise<MeetingCollabOut> {
  return typedCall<MeetingCollabOut>(`/meetings/${encodeURIComponent(sessionId)}/share`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 撤销小组会议分享导入。 */
export async function revokeMeetingShare(sessionId: string): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/meetings/${encodeURIComponent(sessionId)}/share`,
    { method: "DELETE" },
  );
}

/** 创建小组会议行动项item。 */
export async function createMeetingActionItem(
  sessionId: string,
  payload: { content: string; assignee?: string; dueLabel?: string },
): Promise<MeetingActionItemOut> {
  return typedCall<MeetingActionItemOut>(`/meetings/${encodeURIComponent(sessionId)}/actions`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 局部更新小组会议行动项item。 */
export async function patchMeetingActionItem(
  sessionId: string,
  actionId: string,
  payload: { done?: boolean; content?: string; assignee?: string; dueLabel?: string; actorName?: string },
): Promise<MeetingActionItemOut> {
  return typedCall<MeetingActionItemOut>(
    `/meetings/${encodeURIComponent(sessionId)}/actions/${encodeURIComponent(actionId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

/** 删除小组会议行动项item。 */
export async function deleteMeetingActionItem(
  sessionId: string,
  actionId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/meetings/${encodeURIComponent(sessionId)}/actions/${encodeURIComponent(actionId)}`,
    { method: "DELETE" },
  );
}

/** 创建owner小组会议comment。 */
export async function createOwnerMeetingComment(
  sessionId: string,
  payload: { authorName?: string; sectionRef?: string; content: string },
): Promise<MeetingCommentOut> {
  return typedCall<MeetingCommentOut>(`/meetings/${encodeURIComponent(sessionId)}/comments`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 拉取public小组会议分享导入。 */
export async function fetchPublicMeetingShare(shareToken: string): Promise<PublicMeetingShareOut> {
  return typedCall<PublicMeetingShareOut>(`/share/meetings/${encodeURIComponent(shareToken)}`);
}

/** 处理guest切换小组会议行动项。 */
export async function guestToggleMeetingAction(
  shareToken: string,
  actionId: string,
  payload: { done: boolean; actorName: string },
): Promise<MeetingActionItemOut> {
  return typedCall<MeetingActionItemOut>(
    `/share/meetings/${encodeURIComponent(shareToken)}/actions/${encodeURIComponent(actionId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

/** 处理guest新增小组会议comment。 */
export async function guestAddMeetingComment(
  shareToken: string,
  payload: { authorName: string; sectionRef?: string; content: string },
): Promise<MeetingCommentOut> {
  return typedCall<MeetingCommentOut>(
    `/share/meetings/${encodeURIComponent(shareToken)}/comments`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

/** 拉取学习报告sources。 */
export async function fetchReportSources(): Promise<ReportSourcesOut> {
  return typedCall<ReportSourcesOut>("/reports/sources");
}

/** 拉取synthesized报告列表。 */
export async function fetchSynthesizedReports(): Promise<MultiReportSummaryOut[]> {
  return typedCall<MultiReportSummaryOut[]>("/reports");
}

/** 拉取synthesized学习报告。 */
export async function fetchSynthesizedReport(reportId: string): Promise<MultiReportOut> {
  return typedCall<MultiReportOut>(`/reports/${encodeURIComponent(reportId)}`);
}

/** 生成synthesized学习报告。 */
export async function generateSynthesizedReport(payload: {
  title?: string;
  reportType?: ReportType;
  topicId?: string | null;
  sessionIds: string[];
  coursewareIds: string[];
  meetingIds: string[];
  customInstructions?: string;
}): Promise<MultiReportOut> {
  return typedCall<MultiReportOut>("/reports/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 更新synthesized学习报告。 */
export async function updateSynthesizedReport(
  reportId: string,
  payload: { title?: string; contentMd?: string },
): Promise<MultiReportOut> {
  return typedCall<MultiReportOut>(`/reports/${encodeURIComponent(reportId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

/** 删除synthesized学习报告。 */
export async function deleteSynthesizedReport(
  reportId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(`/reports/${encodeURIComponent(reportId)}`, {
    method: "DELETE",
  });
}

/** 处理学习报告导出地址。 */
export function reportExportUrl(reportId: string, format: "md" | "docx"): string {
  return resolveUrl(`/reports/${encodeURIComponent(reportId)}.${format}`);
}

// ---------------------------------------------------------------------------
// Privacy & Personal Data Autonomy
// ---------------------------------------------------------------------------
export interface PrivacySettingsOut {
  autoCleanAudioAfterCompile: boolean;
  audioFilesCount: number;
  audioBytesTotal: number;
  cleanableAudioFiles: number;
  cleanableAudioBytes: number;
}

export interface CleanAudioResultOut extends PrivacySettingsOut {
  cleanedFiles: number;
  bytesFreed: number;
  sessionsCleaned: number;
}

/** 拉取隐私与数据设置。 */
export async function fetchPrivacySettings(): Promise<PrivacySettingsOut> {
  return typedCall<PrivacySettingsOut>("/settings/privacy");
}

/** 更新隐私与数据设置。 */
export async function updatePrivacySettings(payload: {
  autoCleanAudioAfterCompile: boolean;
}): Promise<PrivacySettingsOut> {
  return typedCall<PrivacySettingsOut>("/settings/privacy", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** 清理compiled课堂录音。 */
export async function cleanCompiledAudio(): Promise<CleanAudioResultOut> {
  return typedCall<CleanAudioResultOut>("/settings/privacy/clean-audio", {
    method: "POST",
  });
}

/** 下载personaldata导出。 */
export async function downloadPersonalDataExport(): Promise<Blob> {
  const res = await fetch(resolveUrl("/settings/privacy/export-all"), {
    method: "GET",
    headers: authHeaders(),
  });
  if (!res.ok) {
    throw new ApiError("EXPORT_FAILED", `导出失败 (HTTP ${res.status})`, res.status);
  }
  return res.blob();
}

/** 删除current账号。 */
export async function deleteCurrentAccount(): Promise<{ deleted: boolean; accountId: string }> {
  return typedCall<{ deleted: boolean; accountId: string }>("/auth/account", {
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Archive Vault (Semester & Course Archiving)
// ---------------------------------------------------------------------------
export interface ArchiveVaultSummary {
  archivedCoursesCount: number;
  archivedSemestersCount: number;
  totalSessions: number;
  totalNotes: number;
  totalFlashcards: number;
  totalHomework: number;
  totalCourseware: number;
  totalTerms: number;
}

export interface ArchiveCourseRecentSession {
  id: string;
  title: string;
  startedAt?: string | null;
}

export interface ArchiveCourseCard {
  id: string;
  name: string;
  code?: string | null;
  term?: string | null;
  disciplineCategory: string;
  isArchived: boolean;
  archivedAt?: string | null;
  archivedSemester: string;
  sessionCount: number;
  noteCount: number;
  flashcardCount: number;
  homeworkCount: number;
  coursewareCount: number;
  termCount: number;
  recentSessions: ArchiveCourseRecentSession[];
}

export interface ArchiveSemesterGroup {
  semesterId?: string | null;
  semesterName: string;
  isSemesterArchived: boolean;
  archivedAt?: string | null;
  courses: ArchiveCourseCard[];
}

export interface ActiveSemesterCandidate {
  id: string;
  name: string;
  isCurrent: boolean;
  totalWeeks: number;
  startDate?: string | null;
  activeCourseCount: number;
  sessionCount: number;
  flashcardCount: number;
  coursewareCount: number;
}

export interface ArchiveVaultOut {
  summary: ArchiveVaultSummary;
  semesters: ArchiveSemesterGroup[];
  activeSemesters: ActiveSemesterCandidate[];
  activeCourses: ArchiveCourseCard[];
}

export interface ArchivedCourseDetailOut {
  course: Course;
  sessions: Array<{
    id: string;
    title: string;
    sessionMode: string;
    startedAt?: string | null;
  }>;
  flashcards: Array<{
    id: string;
    frontMd: string;
    backMd: string;
    repetitions: number;
  }>;
  homework: Array<{
    id: string;
    sessionId: string;
    title: string;
    status: string;
    dueAt?: string | null;
  }>;
  courseware: Array<{
    id: string;
    title: string;
    fileName: string;
    fileType: string;
    pageCount: number;
  }>;
  terms: Array<{
    id: string;
    canonicalTerm: string;
    definitionMd?: string | null;
    hitCount: number;
  }>;
}

export interface SemesterArchiveResultOut {
  semesterId: string;
  semesterName: string;
  isArchived: boolean;
  archivedCoursesCount: number;
  archivedCourseIds: string[];
  skippedSharedCourseIds: string[];
}

export interface SemesterRestoreResultOut {
  semesterId: string;
  semesterName: string;
  isArchived: boolean;
  restoredCoursesCount: number;
  restoredCourseIds: string[];
}

/** 拉取学期归档vault。 */
export async function fetchArchiveVault(q?: string): Promise<ArchiveVaultOut> {
  const suffix = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return typedCall<ArchiveVaultOut>(`/archive/vault${suffix}`);
}

/** 拉取archived课程detail。 */
export async function fetchArchivedCourseDetail(courseId: string): Promise<ArchivedCourseDetailOut> {
  return typedCall<ArchivedCourseDetailOut>(`/archive/courses/${encodeURIComponent(courseId)}`);
}

/** 归档课程。 */
export async function archiveCourse(
  courseId: string,
  semesterLabel?: string | null,
): Promise<Course> {
  return typedCall<Course>(`/courses/${encodeURIComponent(courseId)}/archive`, {
    method: "POST",
    body: JSON.stringify(semesterLabel ? { semester: semesterLabel } : {}),
  });
}

/** 恢复课程。 */
export async function restoreCourse(courseId: string): Promise<Course> {
  return typedCall<Course>(`/courses/${encodeURIComponent(courseId)}/restore`, {
    method: "POST",
  });
}

/** 归档学期。 */
export async function archiveSemester(
  semesterId: string,
  force = false,
): Promise<SemesterArchiveResultOut> {
  return typedCall<SemesterArchiveResultOut>(
    `/semesters/${encodeURIComponent(semesterId)}/archive`,
    {
      method: "POST",
      body: JSON.stringify({ force }),
    },
  );
}

/** 恢复学期。 */
export async function restoreSemester(semesterId: string): Promise<SemesterRestoreResultOut> {
  return typedCall<SemesterRestoreResultOut>(
    `/semesters/${encodeURIComponent(semesterId)}/restore`,
    {
      method: "POST",
    },
  );
}

// ---------------------------------------------------------------------------
// Class, Deadline & Review Local Reminders + Android Desktop Widget
// ---------------------------------------------------------------------------
export interface ReminderPreferencesOut {
  enabled: boolean;
  classReminderEnabled: boolean;
  classLeadMinutes: number;
  homeworkReminderEnabled: boolean;
  homeworkLeadHours: number;
  reviewReminderEnabled: boolean;
  reviewDailyTime: string;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

export interface ScheduledReminderItem {
  id: string;
  kind: "class" | "homework" | "review";
  title: string;
  body: string;
  triggerAtMs: number;
  triggerAtIso: string;
  courseName: string;
  route: string;
}

export interface WidgetTodaySlotOut {
  slotId: string;
  courseId?: string | null;
  courseName: string;
  location?: string;
  startTime: string;
  endTime: string;
  startEpochMs: number;
  endEpochMs: number;
}

export interface WidgetSnapshotOut {
  weekLabel: string;
  dayDate?: string;
  status: "in_class" | "upcoming" | "done_today" | "empty";
  headline: string;
  subline: string;
  countdownLabel: string;
  primaryRoute: string;
  courseId?: string | null;
  slotId?: string | null;
  dueFlashcardCount: number;
  openHomeworkCount: number;
  pendingReviewCount: number;
  todayClassCount: number;
  todaySlots?: WidgetTodaySlotOut[];
  updatedAt: string;
}

export interface RemindersFeedOut {
  preferences: ReminderPreferencesOut;
  widgetSnapshot: WidgetSnapshotOut;
  reminders: ScheduledReminderItem[];
  generatedAt: string;
}

/** 拉取学习提醒设置。 */
export async function fetchReminderSettings(): Promise<ReminderPreferencesOut> {
  return typedCall<ReminderPreferencesOut>("/settings/reminders");
}

/** 更新学习提醒设置。 */
export async function updateReminderSettings(
  payload: Partial<ReminderPreferencesOut>,
): Promise<ReminderPreferencesOut> {
  return typedCall<ReminderPreferencesOut>("/settings/reminders", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** 拉取提醒列表feed。 */
export async function fetchRemindersFeed(days = 7): Promise<RemindersFeedOut> {
  return typedCall<RemindersFeedOut>(`/reminders/feed?days=${encodeURIComponent(String(days))}`);
}

// ---------------------------------------------------------------------------
// Exam Sprint Mode (期末冲刺模式)
// ---------------------------------------------------------------------------
export interface ExamSprintTask {
  id: string;
  kind: "mastery" | "flashcard" | "homework" | "notes" | "weakness";
  title: string;
  subtitle: string;
  estimatedMin: number;
  done: boolean;
  completedAt?: string | null;
  conceptLabel?: string | null;
  sourceProblemMd?: string | null;
  route: string;
  courseId?: string | null;
  sessionId?: string | null;
}

export interface ExamSprintDay {
  dayIndex: number;
  date: string;
  phase: "薄弱点攻坚" | "全真强化" | "考前保温" | string;
  focusLabel: string;
  estimatedMinutes: number;
  tasks: ExamSprintTask[];
}

export interface ExamSprintWeakPoint {
  concept: string;
  severityScore: number;
  priority: "high" | "medium" | "low" | string;
  doubtCount: number;
  correctionCount: number;
  masteryFailCount: number;
  courseId?: string | null;
  recommendedAction: string;
}

export interface ExamSprintOut {
  id: string;
  courseId?: string | null;
  courseName: string;
  title: string;
  examDate: string;
  daysLeft: number;
  targetScore: number;
  dailyMinutes: number;
  status: string;
  totalTasks: number;
  completedTasks: number;
  progressPct: number;
  readinessScore: number;
  highPriorityWeakCount: number;
  dueFlashcards: number;
  openHomeworkCount: number;
  todayPlan?: ExamSprintDay | null;
  days: ExamSprintDay[];
  weakPoints: ExamSprintWeakPoint[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** 拉取考试sprints。 */
export async function fetchExamSprints(): Promise<ExamSprintOut[]> {
  return typedCall<ExamSprintOut[]>("/sprints");
}

/** 创建考试期末冲刺计划。 */
export async function createExamSprint(payload: {
  courseId?: string | null;
  title?: string;
  examDate: string;
  dailyMinutes?: number;
  targetScore?: number;
}): Promise<ExamSprintOut> {
  return typedCall<ExamSprintOut>("/sprints", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 拉取考试期末冲刺计划。 */
export async function fetchExamSprint(sprintId: string): Promise<ExamSprintOut> {
  return typedCall<ExamSprintOut>(`/sprints/${encodeURIComponent(sprintId)}`);
}

/** 切换考试期末冲刺计划task。 */
export async function toggleExamSprintTask(
  sprintId: string,
  taskId: string,
  done: boolean,
): Promise<ExamSprintOut> {
  return typedCall<ExamSprintOut>(
    `/sprints/${encodeURIComponent(sprintId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ done }),
    },
  );
}

/** 处理regenerate考试期末冲刺计划。 */
export async function regenerateExamSprint(
  sprintId: string,
  payload?: {
    examDate?: string;
    dailyMinutes?: number;
    targetScore?: number;
  },
): Promise<ExamSprintOut> {
  return typedCall<ExamSprintOut>(`/sprints/${encodeURIComponent(sprintId)}/regenerate`, {
    method: "POST",
    body: JSON.stringify(payload ?? {}),
  });
}

/** 删除考试期末冲刺计划。 */
export async function deleteExamSprint(
  sprintId: string,
): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/sprints/${encodeURIComponent(sprintId)}`,
    { method: "DELETE" },
  );
}

// ---------------------------------------------------------------------------
// Unified Global Search (Notes, Courseware, Audio, Flashcards, Terms)
// ---------------------------------------------------------------------------
export type UnifiedSearchType = "notes" | "courseware" | "audio" | "flashcards" | "terms";

export interface UnifiedNoteHit {
  id: string;
  type: "notes";
  noteId: string;
  sessionId: string;
  sessionTitle: string;
  courseId: string;
  courseName: string;
  isArchived?: boolean;
  blockType: string;
  title: string;
  snippet: string;
  confidenceScore: number;
  needsReview: boolean;
  createdAt?: string | null;
}

export interface UnifiedCoursewareHit {
  id: string;
  type: "courseware";
  coursewareId: string;
  title: string;
  fileName: string;
  fileType: string;
  pageCount: number;
  matchedPage?: number | null;
  courseId?: string | null;
  courseName: string;
  isArchived?: boolean;
  snippet: string;
  updatedAt?: string | null;
}

export interface UnifiedAudioHit {
  id: string;
  type: "audio";
  segmentId: string;
  sessionId: string;
  sessionTitle: string;
  courseId: string;
  courseName: string;
  isArchived?: boolean;
  startMs: number;
  endMs: number;
  speakerLabel?: string | null;
  snippet: string;
  confidence: number;
}

export interface UnifiedFlashcardHit {
  id: string;
  type: "flashcards";
  cardId: string;
  sessionId: string;
  courseId: string;
  courseName: string;
  isArchived?: boolean;
  frontMd: string;
  backMd: string;
  snippet: string;
  tags: string[];
  repetitions: number;
  dueNow: boolean;
}

export interface UnifiedTermHit {
  id: string;
  type: "terms";
  termId: string;
  courseId: string;
  courseName: string;
  isArchived?: boolean;
  canonicalTerm: string;
  aliases: string[];
  definitionMd: string;
  snippet: string;
  hitCount: number;
  source: string;
}

export interface UnifiedSearchOut {
  query: string;
  total: number;
  counts: Record<UnifiedSearchType, number>;
  groups: {
    notes: UnifiedNoteHit[];
    courseware: UnifiedCoursewareHit[];
    audio: UnifiedAudioHit[];
    flashcards: UnifiedFlashcardHit[];
    terms: UnifiedTermHit[];
  };
}

/** 检索多类型统一。 */
export async function searchUnified(
  q: string,
  opts?: {
    courseId?: string | null;
    types?: UnifiedSearchType[];
    limitPerType?: number;
    includeArchived?: boolean;
    signal?: AbortSignal;
  },
): Promise<UnifiedSearchOut> {
  const params = new URLSearchParams({ q: q.trim() });
  if (opts?.courseId) params.set("courseId", opts.courseId);
  if (opts?.types && opts.types.length > 0) params.set("types", opts.types.join(","));
  if (opts?.limitPerType) params.set("limitPerType", String(opts.limitPerType));
  if (opts?.includeArchived === false) params.set("includeArchived", "false");
  return typedCall<UnifiedSearchOut>(`/search/unified?${params.toString()}`, {
    signal: opts?.signal,
  });
}

// ---------------------------------------------------------------------------
// Weekly Study Digest (每周学习周报)
// ---------------------------------------------------------------------------
export interface WeeklyDailyItem {
  dayIndex: number;
  weekdayLabel: string;
  date: string;
  recordingMinutes: number;
  sessionsCount: number;
  notesCount: number;
  reviewsCount: number;
}

export interface WeeklyCourseItem {
  courseId: string;
  courseName: string;
  recordingMinutes: number;
  sessionsCount: number;
  notesCount: number;
}

export interface WeeklyWeaknessChangeItem {
  concept: string;
  courseName: string;
  status: "mastered" | "improved" | "emerging" | "persistent" | string;
  prevCount: number;
  currCount: number;
  delta: number;
  masteryPassed: boolean;
  summary: string;
}

export interface WeeklyDigestOut {
  id: string;
  weekStart: string;
  weekEnd: string;
  dateRangeLabel: string;
  title: string;
  pinnedToHome: boolean;
  dismissedOnHome: boolean;
  showOnHome: boolean;
  isMonday: boolean;
  hasActivity: boolean;
  recordingMinutes: number;
  prevRecordingMinutes: number;
  recordingDeltaMinutes: number;
  sessionsCount: number;
  notesCreatedCount: number;
  notesVerifiedCount: number;
  reviewCompletionRate: number;
  prevReviewCompletionRate: number;
  reviewCompletionDelta: number;
  reviewedFlashcards: number;
  dueFlashcardsTotal: number;
  masteryChecksPassed: number;
  masteryChecksTotal: number;
  homeworkCompleted: number;
  homeworkTotal: number;
  studyActiveDays: number;
  dailyBreakdown: WeeklyDailyItem[];
  courseBreakdown: WeeklyCourseItem[];
  weaknessChanges: {
    masteredCount: number;
    improvedCount: number;
    emergingCount: number;
    totalTracked: number;
    items: WeeklyWeaknessChangeItem[];
  };
  headline: string;
  highlights: string[];
  generatedAt?: string | null;
  updatedAt?: string | null;
}

/** 拉取current每周学习周报学习报告。 */
export async function fetchCurrentWeeklyReport(
  week: "last" | "this" = "last",
  opts?: { refresh?: boolean; refDate?: string },
): Promise<WeeklyDigestOut> {
  const params = new URLSearchParams({ week });
  if (opts?.refresh) params.set("refresh", "true");
  if (opts?.refDate) params.set("refDate", opts.refDate);
  return typedCall<WeeklyDigestOut>(`/weekly-reports/current?${params.toString()}`);
}

/** 拉取每周学习周报报告列表。 */
export async function fetchWeeklyReports(): Promise<WeeklyDigestOut[]> {
  return typedCall<WeeklyDigestOut[]>("/weekly-reports");
}

/** 生成每周学习周报学习报告。 */
export async function generateWeeklyReport(payload?: {
  week?: "last" | "this";
  weekStart?: string;
  pinToHome?: boolean;
}): Promise<WeeklyDigestOut> {
  return typedCall<WeeklyDigestOut>("/weekly-reports/generate", {
    method: "POST",
    body: JSON.stringify(payload ?? {}),
  });
}

/** 更新每周学习周报学习报告首页。 */
export async function updateWeeklyReportHome(
  reportId: string,
  payload: { pinnedToHome?: boolean; dismissedOnHome?: boolean },
): Promise<WeeklyDigestOut> {
  return typedCall<WeeklyDigestOut>(
    `/weekly-reports/${encodeURIComponent(reportId)}/home`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

// ---------------------------------------------------------------------------
// AI Usage & Cost Estimator Dashboard (AI 用量看板)
// ---------------------------------------------------------------------------
export async function fetchUsageStats(opts?: {
  period?: "month" | "7d" | "30d" | "all";
  month?: string;
}): Promise<import("./types").UsageStatsOut> {
  const params = new URLSearchParams();
  if (opts?.period) params.set("period", opts.period);
  if (opts?.month) params.set("month", opts.month);
  const qs = params.toString();
  return typedCall<import("./types").UsageStatsOut>(qs ? `/settings/usage?${qs}` : "/settings/usage");
}

/** 更新AI用量与费用偏好设置。 */
export async function updateUsagePreferences(
  payload: import("./types").UsagePreferencesUpdate,
): Promise<import("./types").UsagePreferencesOut> {
  return typedCall<import("./types").UsagePreferencesOut>("/settings/usage/preferences", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** 清空AI用量与费用data。 */
export async function clearUsageData(month?: string): Promise<{ status: string; message: string }> {
  const params = new URLSearchParams({ confirm: "true" });
  if (month) params.set("month", month);
  return typedCall<{ status: string; message: string }>(`/settings/usage?${params.toString()}`, {
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Focus / Pomodoro Timer (专注计时 · 计入学习统计)
// ---------------------------------------------------------------------------
export async function createFocusSession(
  payload: import("./types").FocusSessionCreate,
): Promise<import("./types").FocusSessionOut> {
  return typedCall<import("./types").FocusSessionOut>("/focus/sessions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 拉取专注番茄钟概览汇总。 */
export async function fetchFocusSummary(days = 7): Promise<import("./types").FocusSummaryOut> {
  return typedCall<import("./types").FocusSummaryOut>(`/focus/summary?days=${encodeURIComponent(String(days))}`);
}

/** 删除专注番茄钟课堂实录。 */
export async function deleteFocusSession(sessionId: string): Promise<{ deleted: boolean; id: string }> {
  return typedCall<{ deleted: boolean; id: string }>(
    `/focus/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
  );
}
