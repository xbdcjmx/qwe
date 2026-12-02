"use client";

import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

import { exportUrl, parseProblem, resolveUrl } from "./api";
import { authHeaders, getAuthSession } from "./auth-session";
import { isNative } from "./device";

export type ExportFormat = "md" | "docx" | "obsidian";

export type ExportOutcome =
  | { status: "web"; url: string }
  | { status: "shared"; path: string }
  | { status: "cancelled" }
  | { status: "error"; message: string };

const MAX_NATIVE_BYTES = 30 * 1024 * 1024;

/** 处理blobbase64。 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : "");
    };
    reader.onerror = () => reject(new Error("读取导出文件失败"));
    reader.readAsDataURL(blob);
  });
}

/**
 * 课堂导出：
 * - Web 交给浏览器下载；
 * - Android 先写入可分享缓存目录，再调用系统分享面板。
 * 大文件不会无依据整体转 base64 塞进 JS；超过 30MB 明确提示改用 Web。
 */
export async function exportSession(
  sessionId: string,
  format: ExportFormat,
): Promise<ExportOutcome> {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (format === "obsidian") {
    return exportFile(
      resolveUrl(`/export/${encodeURIComponent(sessionId)}/obsidian.md`),
      `ScholarPulse-${safeId}-Obsidian.md`,
      "ScholarPulse Obsidian 笔记",
    );
  }
  const name = `ScholarPulse-${safeId}.${format}`;
  return exportFile(exportUrl(sessionId, format), name, "ScholarPulse 课堂笔记");
}

/** 导出Anki牌组apkg。 */
export async function exportAnkiApkg(opts?: {
  courseId?: string | null;
  sessionId?: string | null;
  courseName?: string;
  includeArchived?: boolean;
}): Promise<ExportOutcome> {
  const params = new URLSearchParams();
  if (opts?.sessionId) params.set("sessionId", opts.sessionId);
  else if (opts?.courseId && opts.courseId !== "all") params.set("courseId", opts.courseId);
  if (opts?.includeArchived) params.set("includeArchived", "true");
  const qs = params.toString();
  const slug = (opts?.courseName || "all").replace(/[<>:"/\\|?*\s]+/g, "_").slice(0, 32) || "all";
  return exportFile(
    resolveUrl(`/export/anki.apkg${qs ? `?${qs}` : ""}`),
    `ScholarPulse-Anki-${slug}.apkg`,
    "ScholarPulse Anki 牌组包",
  );
}

/** 导出Obsidian知识库vault。 */
export async function exportObsidianVault(opts?: {
  courseId?: string | null;
  sessionId?: string | null;
  courseName?: string;
  includeFlashcards?: boolean;
  includeTerms?: boolean;
  includeArchived?: boolean;
}): Promise<ExportOutcome> {
  const params = new URLSearchParams();
  if (opts?.sessionId) params.set("sessionId", opts.sessionId);
  else if (opts?.courseId && opts.courseId !== "all") params.set("courseId", opts.courseId);
  if (opts?.includeFlashcards === false) params.set("includeFlashcards", "false");
  if (opts?.includeTerms === false) params.set("includeTerms", "false");
  if (opts?.includeArchived) params.set("includeArchived", "true");
  const qs = params.toString();
  const slug = (opts?.courseName || "Vault").replace(/[<>:"/\\|?*\s]+/g, "_").slice(0, 32) || "Vault";
  return exportFile(
    resolveUrl(`/export/obsidian.zip${qs ? `?${qs}` : ""}`),
    `ScholarPulse-Obsidian-${slug}.zip`,
    "ScholarPulse Obsidian 知识库",
  );
}

/** 导出课表。 */
export function exportTimetable(): Promise<ExportOutcome> {
  return exportFile(resolveUrl("/timetable/export/ics"), "scholarpulse_timetable.ics", "ScholarPulse 课表");
}

/** 导出合成报告（支持 Web 下载与 Capacitor 原生分享）。 */
export function exportSynthesizedReport(
  reportId: string,
  format: "md" | "docx",
  titleSlug?: string,
): Promise<ExportOutcome> {
  const slug = (titleSlug || "report").replace(/[<>:"/\\|?*\s]+/g, "_").slice(0, 36) || "report";
  const path =
    format === "docx"
      ? `/reports/${encodeURIComponent(reportId)}/export.docx`
      : `/reports/${encodeURIComponent(reportId)}/export.md`;
  return exportFile(resolveUrl(path), `${slug}.${format}`, titleSlug || "AI 报告文档");
}

/** 通用 Blob 导出（兼容桌面下载与 Capacitor Android 系统分享）。 */
export async function exportBlobFile(
  blob: Blob,
  filename: string,
  title: string,
): Promise<ExportOutcome> {
  try {
    if (!isNative()) {
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.rel = "noopener";
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      return { status: "web", url: objectUrl };
    }
    if (blob.size > MAX_NATIVE_BYTES) {
      return {
        status: "error",
        message: "导出文件超过 30MB，请在 Web 端下载，或在服务端拆分后重试。",
      };
    }
    const data = await blobToBase64(blob);
    const path = `exports/${getAuthSession()?.account?.id ?? "local"}/${filename}`;
    await Filesystem.writeFile({
      path,
      data,
      directory: Directory.Cache,
      recursive: true,
    });
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    await Share.share({
      title,
      url: uri,
      dialogTitle: title,
    });
    return { status: "shared", path: uri };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancel/i.test(message)) return { status: "cancelled" };
    return { status: "error", message };
  }
}

/** 将 DataURL 图片（如周报海报 PNG）导出/分享。 */
export async function exportDataUrlImage(
  dataUrl: string,
  filename: string,
  title: string,
): Promise<ExportOutcome> {
  try {
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    return exportBlobFile(blob, filename, title);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "error", message };
  }
}

/** 导出文件。 */
async function exportFile(url: string, filename: string, title: string): Promise<ExportOutcome> {
  try {
    const response = await fetch(url, { headers: authHeaders(undefined, url), cache: "no-store" });
    if (!response.ok) throw await parseProblem(response);
    const blob = await response.blob();
    const res = await exportBlobFile(blob, filename, title);
    return res.status === "web" ? { status: "web", url } : res;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancel/i.test(message)) return { status: "cancelled" };
    return { status: "error", message };
  }
}
