import type { CourseSource, NormalizedCourse } from "@scholarpulse/shared";

export interface ParseWeeksResult {
  weeks: number[];
  warnings: string[];
}

export interface ParsedCourseCell {
  name: string;
  className?: string;
  teacher?: string;
  location?: string;
  startSection?: number;
  endSection?: number;
  weeks: number[];
  rawWeekText?: string;
  warnings: string[];
}

export type WeekLifecycleState =
  | "unconfigured"
  | "not_started"
  | "in_progress"
  | "holiday";

export interface WeekStatusResult {
  state: WeekLifecycleState;
  currentWeek: number;
  rawWeek: number | null;
  label: string;
  mondayStr: string | null;
  totalWeeks: number;
}

export interface CalendarDayInfo {
  dayOfWeek: number;
  shortName: string;
  monthNum: number;
  dateNum: number;
  isoDate: string;
  isToday: boolean;
}

export interface CourseWithWeekFlag extends NormalizedCourse {
  isCurrentWeek: boolean;
  /** 若由多段紧邻连堂记录合并而成（如 1–2 节与 3–4 节连成 1–4 节），保留全部原始记录 ID 便于编辑/删除 */
  mergedIds?: string[];
}

export interface CourseGridCluster {
  dayOfWeek: number;
  startSection: number;
  endSection: number;
  primary: CourseWithWeekFlag;
  courses: CourseWithWeekFlag[];
  conflictCount: number;
}

const DEFAULT_MAX_WEEK = 30;
const DAY_SHORT_NAMES = ["一", "二", "三", "四", "五", "六", "日"];
export const COURSE_COLOR_PALETTE = [
  "#DCEEFF", // 1. 晴空浅蓝
  "#D8F5E5", // 2. 薄荷浅绿
  "#D6F3FA", // 3. 冰川浅青
  "#E4F6DF", // 4. 嫩芽青绿
  "#E3EBFF", // 5. 云雾矢车菊蓝
  "#DCF6F2", // 6. 海盐松绿
  "#E9F7DA", // 7. 青柠微绿
  "#DFEEFF", // 8. 晨露淡蓝
  "#EDE8FF", // 9. 淡丁香浅紫
  "#DDF7F7", // 10. 浅碧湖青
  "#FDF1D8", // 11. 浅蜜杏黄
  "#DCF3FF", // 12. 澄空冰蓝
  "#E7F2E8", // 13. 豆蔻森绿
  "#E8EAFF", // 14. 轻云靛蓝
  "#FAF6D9", // 15. 浅柚奶黄
  "#FFE0EB", // 16. 樱桃浅粉
] as const;

export interface CoursePastelTheme {
  swatch: string;
  bg: string;
  topBar: string;
  border: string;
  text: string;
  badgeBg: string;
  darkBg: string;
  darkBorder: string;
  darkText: string;
}

const PASTEL_THEMES: readonly CoursePastelTheme[] = [
  { swatch: "#DCEEFF", bg: "rgba(232, 243, 255, 0.96)", topBar: "#B8D7FA", border: "rgba(184, 215, 250, 0.72)", text: "#1E4E8C", badgeBg: "rgba(37, 99, 235, 0.14)", darkBg: "rgba(59, 130, 246, 0.22)", darkBorder: "rgba(96, 165, 250, 0.38)", darkText: "#DBEAFE" },
  { swatch: "#D8F5E5", bg: "rgba(229, 249, 238, 0.96)", topBar: "#A8E5C3", border: "rgba(168, 229, 195, 0.72)", text: "#146347", badgeBg: "rgba(16, 185, 129, 0.14)", darkBg: "rgba(16, 185, 129, 0.22)", darkBorder: "rgba(52, 211, 153, 0.38)", darkText: "#D1FAE5" },
  { swatch: "#D6F3FA", bg: "rgba(229, 247, 252, 0.96)", topBar: "#A5E1F2", border: "rgba(165, 225, 242, 0.72)", text: "#115F75", badgeBg: "rgba(6, 182, 212, 0.14)", darkBg: "rgba(6, 182, 212, 0.22)", darkBorder: "rgba(34, 211, 238, 0.38)", darkText: "#CFFAFE" },
  { swatch: "#E4F6DF", bg: "rgba(236, 250, 232, 0.96)", topBar: "#B6E6A9", border: "rgba(182, 230, 169, 0.70)", text: "#246638", badgeBg: "rgba(34, 197, 94, 0.14)", darkBg: "rgba(34, 197, 94, 0.20)", darkBorder: "rgba(74, 222, 128, 0.36)", darkText: "#DCFCE7" },
  { swatch: "#E3EBFF", bg: "rgba(235, 240, 255, 0.96)", topBar: "#C0CBFA", border: "rgba(192, 203, 250, 0.70)", text: "#354996", badgeBg: "rgba(99, 102, 241, 0.14)", darkBg: "rgba(99, 102, 241, 0.22)", darkBorder: "rgba(129, 140, 248, 0.38)", darkText: "#E0E7FF" },
  { swatch: "#DCF6F2", bg: "rgba(231, 250, 247, 0.96)", topBar: "#A5E4DA", border: "rgba(165, 228, 218, 0.70)", text: "#126459", badgeBg: "rgba(20, 184, 166, 0.14)", darkBg: "rgba(20, 184, 166, 0.22)", darkBorder: "rgba(45, 212, 191, 0.38)", darkText: "#CCFBF1" },
  { swatch: "#E9F7DA", bg: "rgba(241, 251, 230, 0.96)", topBar: "#C6E89F", border: "rgba(198, 232, 159, 0.65)", text: "#3F6212", badgeBg: "rgba(101, 163, 13, 0.15)", darkBg: "rgba(132, 204, 22, 0.19)", darkBorder: "rgba(163, 230, 53, 0.34)", darkText: "#ECFCCB" },
  { swatch: "#DFEEFF", bg: "rgba(233, 244, 255, 0.96)", topBar: "#B7D5FC", border: "rgba(183, 213, 252, 0.70)", text: "#1D4ED8", badgeBg: "rgba(59, 130, 246, 0.14)", darkBg: "rgba(56, 189, 248, 0.20)", darkBorder: "rgba(125, 211, 252, 0.36)", darkText: "#E0F2FE" },
  { swatch: "#EDE8FF", bg: "rgba(242, 238, 255, 0.96)", topBar: "#CFC2FA", border: "rgba(207, 194, 250, 0.68)", text: "#5A3D94", badgeBg: "rgba(139, 92, 246, 0.14)", darkBg: "rgba(139, 92, 246, 0.20)", darkBorder: "rgba(167, 139, 250, 0.36)", darkText: "#EDE9FE" },
  { swatch: "#DDF7F7", bg: "rgba(232, 250, 250, 0.96)", topBar: "#A8E5E5", border: "rgba(168, 229, 229, 0.68)", text: "#0F6670", badgeBg: "rgba(8, 145, 178, 0.14)", darkBg: "rgba(20, 184, 166, 0.20)", darkBorder: "rgba(94, 234, 212, 0.34)", darkText: "#CCFBF1" },
  { swatch: "#FDF1D8", bg: "rgba(254, 246, 229, 0.96)", topBar: "#F8D29B", border: "rgba(248, 210, 155, 0.70)", text: "#8B5015", badgeBg: "rgba(245, 158, 11, 0.15)", darkBg: "rgba(245, 158, 11, 0.19)", darkBorder: "rgba(251, 191, 36, 0.34)", darkText: "#FEF3C7" },
  { swatch: "#DCF3FF", bg: "rgba(232, 247, 255, 0.96)", topBar: "#B0DFF9", border: "rgba(176, 223, 249, 0.70)", text: "#0E5A8A", badgeBg: "rgba(14, 165, 233, 0.14)", darkBg: "rgba(14, 165, 233, 0.20)", darkBorder: "rgba(56, 189, 248, 0.34)", darkText: "#E0F2FE" },
  { swatch: "#E7F2E8", bg: "rgba(238, 247, 239, 0.96)", topBar: "#B5DBBA", border: "rgba(181, 219, 186, 0.68)", text: "#2B5B3B", badgeBg: "rgba(34, 139, 84, 0.14)", darkBg: "rgba(52, 211, 153, 0.18)", darkBorder: "rgba(110, 231, 183, 0.32)", darkText: "#D1FAE5" },
  { swatch: "#E8EAFF", bg: "rgba(238, 240, 255, 0.96)", topBar: "#C3C8FA", border: "rgba(195, 200, 250, 0.70)", text: "#3E438E", badgeBg: "rgba(99, 102, 241, 0.14)", darkBg: "rgba(129, 140, 248, 0.20)", darkBorder: "rgba(165, 180, 252, 0.34)", darkText: "#E0E7FF" },
  { swatch: "#FAF6D9", bg: "rgba(253, 250, 229, 0.96)", topBar: "#F2DF8D", border: "rgba(242, 223, 141, 0.68)", text: "#735F11", badgeBg: "rgba(202, 138, 4, 0.15)", darkBg: "rgba(234, 179, 8, 0.18)", darkBorder: "rgba(250, 204, 21, 0.32)", darkText: "#FEF9C3" },
  { swatch: "#FFE0EB", bg: "rgba(255, 235, 242, 0.96)", topBar: "#F6B4CB", border: "rgba(246, 180, 203, 0.72)", text: "#9E2154", badgeBg: "rgba(236, 72, 153, 0.14)", darkBg: "rgba(236, 72, 153, 0.20)", darkBorder: "rgba(244, 114, 182, 0.36)", darkText: "#FCE7F3" },
];

const PASTEL_THEME_BY_SWATCH = new Map<string, CoursePastelTheme>(
  PASTEL_THEMES.map((t) => [t.swatch.toLowerCase(), t]),
);

const LEGACY_HEX_TO_THEME_IDX: Record<string, number> = {
  "#2563eb": 0,
  "#4b7bff": 0,
  "#0891b2": 2,
  "#059669": 1,
  "#0d9488": 5,
  "#4f46e5": 4,
  "#7c3aed": 8,
  "#d97706": 10,
  "#db2777": 15,
  "#e11d48": 15,
  "#ffebe3": 15,
  "#fbe9f1": 15,
};

/** 规范化课程颜色key。 */
export function normalizeCourseColorKey(name?: string | null): string {
  return (name || "").trim().replace(/\s+/g, "").toLowerCase();
}

/** 处理hash课程key。 */
function hashCourseKey(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Resolve a course into one of 16 soft minimalist light-pastel themes.
 * Legacy 8-color defaults are deterministically upgraded by course name so
 * courses spread cleanly across all 16 colors and identical courses always match.
 */
/** 解析定位pastel课程浅/深色主题。 */
export function resolvePastelCourseTheme(
  rawColor?: string | null,
  seedText?: string,
): CoursePastelTheme {
  const key = (rawColor || "").trim().toLowerCase();
  const explicitPastel = key ? PASTEL_THEME_BY_SWATCH.get(key) : undefined;
  if (explicitPastel) return explicitPastel;

  const normSeed = normalizeCourseColorKey(seedText);
  if (normSeed && (!key || key in LEGACY_HEX_TO_THEME_IDX)) {
    return PASTEL_THEMES[hashCourseKey(normSeed) % PASTEL_THEMES.length];
  }
  if (key && key in LEGACY_HEX_TO_THEME_IDX) {
    return PASTEL_THEMES[LEGACY_HEX_TO_THEME_IDX[key]];
  }
  const fallbackKey = normSeed || key || "course";
  return PASTEL_THEMES[hashCourseKey(fallbackKey) % PASTEL_THEMES.length];
}

/**
 * Build a semester-wide lookup guaranteeing identical course names always share
 * the exact same pastel theme across all days/slots.
 */
/** 构建课程颜色map。 */
export function buildCourseColorMap(
  courses: ReadonlyArray<{ name: string; color?: string | null }>,
): Map<string, CoursePastelTheme> {
  const result = new Map<string, CoursePastelTheme>();
  for (const c of courses) {
    const k = normalizeCourseColorKey(c.name);
    if (!k) continue;
    const raw = (c.color || "").trim().toLowerCase();
    const explicitPastel = raw ? PASTEL_THEME_BY_SWATCH.get(raw) : undefined;
    if (explicitPastel && !result.has(k)) {
      result.set(k, explicitPastel);
    }
  }
  for (const c of courses) {
    const k = normalizeCourseColorKey(c.name);
    if (!k || result.has(k)) continue;
    result.set(k, resolvePastelCourseTheme(c.color, c.name));
  }
  return result;
}

/**
 * Pure synchronous SHA-256 hex digest (UTF-8 input) without Node/WebCrypto dependency.
 */
/** 处理sha256hex。 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}

/**
 * Deterministic SHA-256 hash over canonical NormalizedCourse fields for idempotency & deduplication.
 */
/** 计算课程hash。 */
export function computeCourseHash(course: {
  name: string;
  className?: string | null;
  teacher?: string | null;
  location?: string | null;
  dayOfWeek: number;
  startSection: number;
  endSection: number;
  weeks: number[];
}): string {
  const weeksSorted = Array.from(new Set(course.weeks.filter((w) => Number.isInteger(w) && w > 0))).sort(
    (a, b) => a - b,
  );
  const canonical = [
    (course.name || "").trim(),
    (course.className || "").trim(),
    (course.teacher || "").trim(),
    (course.location || "").trim(),
    String(course.dayOfWeek),
    String(course.startSection),
    String(course.endSection),
    weeksSorted.join(","),
  ].join("|");
  return sha256Hex(canonical);
}

/**
 * Parse academic week expressions such as:
 * - "1-16周", "第1-16周", "1~16", "1至16周"
 * - "1-15周(单)", "2-16双周", "1-15单"
 * - "1-3, 5, 7-11(单), 14-16(双)"
 * Returns sorted deduplicated positive integer array and non-fatal warnings.
 */
export function parseWeeks(rawText: string, maxWeek = DEFAULT_MAX_WEEK): ParseWeeksResult {
  const text = (rawText || "").trim();
  if (!text) {
    return { weeks: [], warnings: ["周次文本为空"] };
  }

  const warnings: string[] = [];
  const weekSet = new Set<number>();

  // Detect global parity if specified once at the very end outside individual commas (e.g. "1-3,5-9周(单)")
  let globalParity: "odd" | "even" | null = null;
  let cleaned = text
    .replace(/[（(]\s*第?\s*/g, "(")
    .replace(/\s*[）)]/g, ")")
    .replace(/[—–~至]/g, "-")
    .replace(/第/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // If the entire expression ends with "(单)" / "单周" / "(双)" / "双周" and individual segments don't have their own parity
  const trailingParityMatch = cleaned.match(/(?:\(\s*(单|双)\s*周?\s*\)|(单|双)\s*周?)$/);
  if (trailingParityMatch && !/[（(]\s*(?:单|双)/.test(cleaned.slice(0, trailingParityMatch.index))) {
    const marker = trailingParityMatch[1] || trailingParityMatch[2];
    if (cleaned.includes(",") || cleaned.includes("、") || cleaned.includes(";")) {
      globalParity = marker === "单" ? "odd" : "even";
      cleaned = cleaned.slice(0, trailingParityMatch.index).trim();
    }
  }

  const segments = cleaned.split(/[,，、;；]+/).map((s) => s.trim()).filter(Boolean);
  for (const segment of segments) {
    let segParity: "odd" | "even" | null = globalParity;
    if (/单\s*周?/.test(segment)) segParity = "odd";
    else if (/双\s*周?/.test(segment)) segParity = "even";

    const stripped = segment
      .replace(/\(?\s*(?:单|双)\s*周?\s*\)?/g, "")
      .replace(/周/g, "")
      .trim();
    if (!stripped) continue;

    const rangeMatch = stripped.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < start || end > maxWeek) {
        warnings.push(`周次范围异常: ${segment}`);
        continue;
      }
      for (let w = start; w <= end; w += 1) {
        if (segParity === "odd" && w % 2 === 0) continue;
        if (segParity === "even" && w % 2 === 1) continue;
        weekSet.add(w);
      }
      continue;
    }

    const singleMatch = stripped.match(/^(\d{1,2})$/);
    if (singleMatch) {
      const w = Number(singleMatch[1]);
      if (w < 1 || w > maxWeek) {
        warnings.push(`周次数值超出范围: ${segment}`);
        continue;
      }
      if (segParity === "odd" && w % 2 === 0) continue;
      if (segParity === "even" && w % 2 === 1) continue;
      weekSet.add(w);
      continue;
    }

    // Fallback: extract embedded numbers/ranges if messy text remains
    const embeddedRanges = Array.from(stripped.matchAll(/(\d{1,2})\s*-\s*(\d{1,2})/g));
    if (embeddedRanges.length > 0) {
      for (const m of embeddedRanges) {
        const start = Number(m[1]);
        const end = Number(m[2]);
        if (start >= 1 && end >= start && end <= maxWeek) {
          for (let w = start; w <= end; w += 1) {
            if (segParity === "odd" && w % 2 === 0) continue;
            if (segParity === "even" && w % 2 === 1) continue;
            weekSet.add(w);
          }
        } else {
          warnings.push(`周次范围异常: ${m[0]}`);
        }
      }
    } else {
      warnings.push(`无法解析周次片段: ${segment}`);
    }
  }

  const weeks = Array.from(weekSet).sort((a, b) => a - b);
  if (weeks.length === 0 && warnings.length === 0) {
    warnings.push(`未提取到有效周次: ${rawText}`);
  }
  return { weeks, warnings };
}

/**
 * Generic lexical parser for an academic timetable grid cell.
 * Splits multiple stacked courses in the same time slot and extracts name, className, weeks, sections, teacher, location.
 */
/** 解析课程cell。 */
export function parseCourseCell(rawText: string): ParsedCourseCell[] {
  const normalizedHtml = (rawText || "")
    .replace(/<hr\b[^>]*>/gi, "\n---\n")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:div|p|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\r\n?/g, "\n");

  const blocks = normalizedHtml
    .split(/\n\s*(?:---+|\*\*\*+|===+)\s*\n|\n\s*\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const results: ParsedCourseCell[] = [];
  for (const block of blocks) {
    const warnings: string[] = [];
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && l !== "-" && l !== "—");
    if (lines.length === 0) continue;

    // 1. Extract explicit section expression e.g. "(1-2节)" / "第3-4节"
    let startSection: number | undefined;
    let endSection: number | undefined;
    const secMatch = block.match(/[（(]?\s*(?:第\s*)?(\d{1,2})\s*(?:[-–~至,、]\s*(\d{1,2}))?\s*节\s*[）)]?/);
    if (secMatch) {
      const s = Number(secMatch[1]);
      const e = secMatch[2] ? Number(secMatch[2]) : s;
      if (s >= 1 && e >= s && e <= 16) {
        startSection = s;
        endSection = e;
      }
    }

    // 2. Extract week expression e.g. "1-16周(单)", "1-3,5,7周", "[1-16周]"
    let weeks: number[] = [];
    let rawWeekText: string | undefined;
    const weekMatch = block.match(
      /[（(\[]?\s*(?:第\s*)?(\d{1,2}(?:\s*[-–~至,，、]\s*\d{1,2})*(?:\s*[（(]?\s*(?:单|双)\s*周?[）)]?)?)\s*周(?:\s*[（(]?\s*(?:单|双)\s*周?[）)]?)?\s*[）)\]]?/,
    );
    if (weekMatch) {
      rawWeekText = weekMatch[0].replace(/^[\[(（\s]+|[\])）\s]+$/g, "").trim();
      const parsed = parseWeeks(rawWeekText);
      weeks = parsed.weeks;
      warnings.push(...parsed.warnings);
    }

    // 3. Extract teacher & location explicitly or heuristically
    let teacher: string | undefined;
    let location: string | undefined;
    const teacherMatch = block.match(/(?:任课教师|授课教师|教师|老师|teacher)\s*[：:]\s*([^\n@\[（(]+)/i);
    if (teacherMatch) {
      teacher = teacherMatch[1].trim().slice(0, 64);
    }
    const locMatch = block.match(/(?:上课地点|教学地点|地点|教室|room)\s*[：:]\s*([^\n\[]+)/i);
    if (locMatch) {
      location = locMatch[1].trim().slice(0, 128);
    }

    // Extract course name & optional className from first meaningful line
    let firstLine = lines[0]
      .replace(/^(?:课程名称|课程名|课程)\s*[：:]\s*/i, "")
      .trim();
    let className: string | undefined;
    const classBracket = firstLine.match(
      /[\[（(]([^\]）)]*(?:班|组|合班|小班|\bclass\b|\bsec(?:tion)?\b|\bgroup\b)[^\]）)]*)[\]）)]/i,
    );
    if (classBracket) {
      className = classBracket[1].trim();
      firstLine = firstLine.replace(classBracket[0], "").trim();
    }

    // If single line packed with @ or spaces (e.g. "高等数学 1-16周 @A101 王老师")
    const atParts = firstLine.split(/\s*@\s*/);
    if (atParts.length > 1 && !location) {
      firstLine = atParts[0].trim();
      const afterAt = atParts.slice(1).join(" ").trim();
      if (afterAt) location = afterAt.split(/\s+/)[0].slice(0, 128);
    }

    // Strip trailing week/section tokens if embedded on firstLine
    if (weekMatch) {
      firstLine = firstLine.replace(weekMatch[0], "").trim();
    }
    if (secMatch) {
      firstLine = firstLine.replace(secMatch[0], "").trim();
    }
    const name = firstLine.replace(/^[\s\-—]+|[\s\-—]+$/g, "").trim();
    if (!name || /^(?:空闲|无|无课|上午|下午|晚上|晚间)$/.test(name)) {
      continue;
    }

    // Inspect remaining lines for teacher / location if still missing
    for (const line of lines.slice(1)) {
      const cleanedLine = line
        .replace(weekMatch?.[0] || "", "")
        .replace(secMatch?.[0] || "", "")
        .replace(/^(?:任课教师|授课教师|教师|老师|teacher)\s*[：:]\s*/i, "")
        .replace(/^(?:上课地点|教学地点|地点|教室|room)\s*[：:]\s*/i, "")
        .trim();
      if (!cleanedLine) continue;

      if (line.startsWith("@") && !location) {
        location = line.slice(1).trim().slice(0, 128);
        continue;
      }
      if (!location && /(?:楼|馆|室|区|厅|场|机房|中心|[A-Za-z]\d{2,4}|\d{3,4}$)/.test(cleanedLine)) {
        location = cleanedLine.slice(0, 128);
        continue;
      }
      if (!teacher && cleanedLine.length <= 24 && !/\d{3}/.test(cleanedLine) && !/周/.test(cleanedLine)) {
        teacher = cleanedLine.slice(0, 64);
      }
    }

    results.push({
      name: name.slice(0, 128),
      ...(className ? { className } : {}),
      ...(teacher ? { teacher } : {}),
      ...(location ? { location } : {}),
      ...(startSection !== undefined ? { startSection } : {}),
      ...(endSection !== undefined ? { endSection } : {}),
      weeks,
      ...(rawWeekText ? { rawWeekText } : {}),
      warnings,
    });
  }

  return results;
}

/**
 * Parse a YYYY-MM-DD or Date into an exact UTC midnight timestamp representing its local calendar date.
 */
/** 处理calendarutcms。 */
function toCalendarUtcMs(input: string | Date): number | null {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return Date.UTC(input.getFullYear(), input.getMonth(), input.getDate());
  }
  const match = (input || "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.getTime();
}

/** 格式化utciso。 */
function formatUtcIso(utcMs: number): string {
  const d = new Date(utcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Compute academic week number and status strictly adhering to ISO Monday alignment:
 * W = floor(daysBetween(D_monday, D_target) / 7) + 1
 */
/** 计算weekstatus。 */
export function calculateWeekStatus(
  startDate: string | Date | null | undefined,
  targetDate: string | Date = new Date(),
  totalWeeks = 20,
): WeekStatusResult {
  const safeTotal = Math.max(1, Math.min(30, Math.round(totalWeeks || 20)));
  if (!startDate) {
    return {
      state: "unconfigured",
      currentWeek: 1,
      rawWeek: null,
      label: "未设置开学日",
      mondayStr: null,
      totalWeeks: safeTotal,
    };
  }
  const startMs = toCalendarUtcMs(startDate);
  const targetMs = toCalendarUtcMs(targetDate);
  if (startMs === null || targetMs === null) {
    return {
      state: "unconfigured",
      currentWeek: 1,
      rawWeek: null,
      label: "未设置开学日",
      mondayStr: null,
      totalWeeks: safeTotal,
    };
  }

  const startDt = new Date(startMs);
  // getUTCDay(): 0 = Sun, 1 = Mon ... 6 = Sat -> ISO offset from Monday = (day + 6) % 7
  const offsetFromMonday = (startDt.getUTCDay() + 6) % 7;
  const mondayMs = startMs - offsetFromMonday * 86400000;
  const deltaDays = Math.round((targetMs - mondayMs) / 86400000);
  const rawWeek = Math.floor(deltaDays / 7) + 1;
  const mondayStr = formatUtcIso(mondayMs);

  if (rawWeek < 1) {
    return {
      state: "not_started",
      currentWeek: 1,
      rawWeek,
      label: "未开学",
      mondayStr,
      totalWeeks: safeTotal,
    };
  }
  if (rawWeek > safeTotal) {
    return {
      state: "holiday",
      currentWeek: safeTotal,
      rawWeek,
      label: "假期中",
      mondayStr,
      totalWeeks: safeTotal,
    };
  }
  return {
    state: "in_progress",
    currentWeek: rawWeek,
    rawWeek,
    label: `第 ${rawWeek} 周`,
    mondayStr,
    totalWeeks: safeTotal,
  };
}

/**
 * Generate the 7 calendar days (Monday..Sunday) for a given selectedWeek.
 */
/** 获取weekdates。 */
export function getWeekDates(
  startDate: string | Date | null | undefined,
  selectedWeek: number,
  today: Date = new Date(),
): { month: number; days: CalendarDayInfo[] } {
  const safeWeek = Math.max(1, selectedWeek);
  const todayUtcMs = toCalendarUtcMs(today) ?? Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const status = calculateWeekStatus(startDate, today);

  let baseMondayMs: number;
  if (status.mondayStr) {
    baseMondayMs = toCalendarUtcMs(status.mondayStr)!;
  } else {
    const todayDt = new Date(todayUtcMs);
    const offset = (todayDt.getUTCDay() + 6) % 7;
    baseMondayMs = todayUtcMs - offset * 86400000 - (safeWeek - 1) * 7 * 86400000;
  }

  const weekStartMs = baseMondayMs + (safeWeek - 1) * 7 * 86400000;
  const month = new Date(weekStartMs).getUTCMonth() + 1;
  const days: CalendarDayInfo[] = [];

  for (let i = 0; i < 7; i += 1) {
    const dayMs = weekStartMs + i * 86400000;
    const dt = new Date(dayMs);
    days.push({
      dayOfWeek: i + 1,
      shortName: DAY_SHORT_NAMES[i],
      monthNum: dt.getUTCMonth() + 1,
      dateNum: dt.getUTCDate(),
      isoDate: formatUtcIso(dayMs),
      isToday: dayMs === todayUtcMs,
    });
  }
  return { month, days };
}

/** 处理sourcepriority。 */
function sourcePriority(source?: CourseSource): number {
  if (source === "manual") return 3;
  if (source === "audit") return 2;
  if (source === "qrcode") return 1;
  return 0;
}

/** 合并同一天紧邻连堂的相同课程（例如 1–2 节 + 3–4 节连成 4 格，或 1 节 + 2 节 + 3 节连成 3 格）。 */
function mergeAdjacentSameCourses(dayCourses: CourseWithWeekFlag[]): CourseWithWeekFlag[] {
  if (dayCourses.length <= 1) return dayCourses;
  const normMeta = (val?: string | null) => (val || "").trim().replace(/\s+/g, "").toLowerCase();
  const compatMeta = (a?: string | null, b?: string | null) => {
    const na = normMeta(a);
    const nb = normMeta(b);
    return !na || !nb || na === nb;
  };
  const sameWeeks = (a: number[], b: number[]) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  };

  const merged: CourseWithWeekFlag[] = [];
  for (const item of dayCourses) {
    const nameKey = normalizeCourseColorKey(item.name);
    let targetIdx = -1;
    for (let i = merged.length - 1; i >= 0; i -= 1) {
      const prev = merged[i];
      if (normalizeCourseColorKey(prev.name) !== nameKey) continue;
      if (prev.isCurrentWeek !== item.isCurrentWeek) continue;
      if (!compatMeta(prev.location, item.location) || !compatMeta(prev.teacher, item.teacher)) continue;
      // 非本周展示时要求周次集合一致；本周展示时只要同一门课紧邻连堂即合并显示
      if (!item.isCurrentWeek && !sameWeeks(prev.weeks, item.weeks)) continue;
      if (item.startSection <= prev.endSection + 1 && prev.startSection <= item.endSection + 1) {
        targetIdx = i;
        break;
      }
    }

    if (targetIdx >= 0) {
      const prev = merged[targetIdx];
      const prevIds = prev.mergedIds ?? (prev.id ? [prev.id] : []);
      const nextIds = item.id ? [...prevIds, item.id] : prevIds;
      const mergedWeeks = Array.from(new Set([...prev.weeks, ...item.weeks])).sort((a, b) => a - b);
      merged[targetIdx] = {
        ...prev,
        startSection: Math.min(prev.startSection, item.startSection),
        endSection: Math.max(prev.endSection, item.endSection),
        teacher: prev.teacher || item.teacher || null,
        location: prev.location || item.location || null,
        weeks: mergedWeeks,
        mergedIds: Array.from(new Set(nextIds)),
      };
    } else {
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Group overlapping courses on the timetable grid and compute primary card + conflict count.
 */
/** 处理groupoverlapping课程列表。 */
export function groupOverlappingCourses(
  courses: NormalizedCourse[],
  currentWeek: number,
  showNonCurrentWeek = true,
): CourseGridCluster[] {
  const tagged: CourseWithWeekFlag[] = [];
  for (const c of courses) {
    const isCurrentWeek = Array.isArray(c.weeks) && c.weeks.includes(currentWeek);
    if (!showNonCurrentWeek && !isCurrentWeek) continue;
    tagged.push({ ...c, isCurrentWeek });
  }

  const byDay = new Map<number, CourseWithWeekFlag[]>();
  for (let d = 1; d <= 7; d += 1) byDay.set(d, []);
  for (const item of tagged) {
    const d = Math.max(1, Math.min(7, item.dayOfWeek));
    byDay.get(d)!.push(item);
  }

  const clusters: CourseGridCluster[] = [];
  for (let day = 1; day <= 7; day += 1) {
    const sortedDayCourses = (byDay.get(day) || []).slice().sort((a, b) => {
      if (a.startSection !== b.startSection) return a.startSection - b.startSection;
      if (a.endSection !== b.endSection) return a.endSection - b.endSection;
      return a.name.localeCompare(b.name);
    });
    const dayCourses = mergeAdjacentSameCourses(sortedDayCourses);

    const visited = new Array<boolean>(dayCourses.length).fill(false);
    for (let i = 0; i < dayCourses.length; i += 1) {
      if (visited[i]) continue;
      visited[i] = true;
      const group: CourseWithWeekFlag[] = [dayCourses[i]];
      let minStart = dayCourses[i].startSection;
      let maxEnd = dayCourses[i].endSection;

      let expanded = true;
      while (expanded) {
        expanded = false;
        for (let j = 0; j < dayCourses.length; j += 1) {
          if (visited[j]) continue;
          const cand = dayCourses[j];
          if (Math.max(minStart, cand.startSection) <= Math.min(maxEnd, cand.endSection)) {
            visited[j] = true;
            group.push(cand);
            minStart = Math.min(minStart, cand.startSection);
            maxEnd = Math.max(maxEnd, cand.endSection);
            expanded = true;
          }
        }
      }

      group.sort((a, b) => {
        if (a.isCurrentWeek !== b.isCurrentWeek) return a.isCurrentWeek ? -1 : 1;
        const priDiff = sourcePriority(b.source) - sourcePriority(a.source);
        if (priDiff !== 0) return priDiff;
        if (a.startSection !== b.startSection) return a.startSection - b.startSection;
        return a.name.localeCompare(b.name);
      });

      const primary = group[0];
      clusters.push({
        dayOfWeek: day,
        startSection: primary.startSection,
        endSection: primary.endSection,
        primary,
        courses: group,
        conflictCount: group.length > 1 ? group.length : 0,
      });
    }
  }

  return clusters;
}
