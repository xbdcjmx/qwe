/** 处理cn。 */
export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

/** 格式化clock。 */
export function formatClock(ms?: number | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "--:--";
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** 格式化elapsed。 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** 处理百分比。 */
export function percent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

/** 处理confidencetone。 */
export function confidenceTone(score: number, needsReview: boolean): string {
  if (needsReview || score < 0.82) {
    return "bg-danger/10 text-danger border-danger/25";
  }
  return "bg-success/10 text-success border-success/25";
}

/** 处理要点块typelabel。 */
export function blockTypeLabel(type: string): string {
  switch (type) {
    case "concept":
      return "概念";
    case "formula":
      return "公式";
    case "example":
      return "例题";
    case "doubt":
      return "疑问";
    default:
      return type;
  }
}

/** 解析后端返回的时间字符串（无时区后缀的 ISO 串默认按 UTC 补齐 Z，避免中国时区慢 8 小时）。 */
export function parseServerDate(value?: string | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // 纯日期如 "2026-12-01" 保持本地日期语义；带时间且无 Z / ±HH:MM 的 ISO 串按 UTC 解析
  const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 格式化日期时间（统一输出本地时区）。 */
export function formatDateTime(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 将分钟数格式化为更符合直觉的倒计时文案（如 220 → "3 小时 40 分钟后"）。 */
export function formatMinutesCountdown(minutes?: number | null): string {
  if (minutes === undefined || minutes === null || Number.isNaN(minutes)) return "";
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 1) return "即将开始";
  if (safe < 60) return `${safe} 分钟后`;
  const hours = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hours} 小时后` : `${hours} 小时 ${rem} 分钟后`;
}

/** 处理human文件size。 */
export function humanFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}