/**
 * 结构化 Markdown 公式规范化：只改写 `$$` 块定界符。
 * 不依赖 React/Next，可被 Node 自检脚本直接导入。
 */

export interface MathNormalizeOptions {
  streaming?: boolean;
}

export interface MathNormalizeResult {
  markdown: string;
  degraded: boolean;
}

interface LinePart {
  content: string;
  eol: string;
}

interface Fence {
  char: string;
  length: number;
}

interface ContainerPrefix {
  linePrefix: string;
  continuationPrefix: string;
  body: string;
}

interface Segment {
  kind: "text" | "block";
  text: string;
  content: string;
}

/** 拆分keepeol。 */
function splitKeepEol(markdown: string): LinePart[] {
  const parts: LinePart[] = [];
  let start = 0;
  for (let index = 0; index < markdown.length; index += 1) {
    const char = markdown[index];
    if (char !== "\n" && char !== "\r") continue;
    const eol = char === "\r" && markdown[index + 1] === "\n" ? "\r\n" : char;
    parts.push({ content: markdown.slice(start, index), eol });
    index += eol.length - 1;
    start = index + 1;
  }
  if (start <= markdown.length) {
    parts.push({ content: markdown.slice(start), eol: "" });
  }
  return parts;
}

/** 解析fence打开。 */
function parseFenceOpen(line: string): Fence | null {
  const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  return { char: match[1][0], length: match[1].length };
}

/** 判断是否fence关闭。 */
function isFenceClose(line: string, fence: Fence): boolean {
  const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
  if (!match) return false;
  return match[1][0] === fence.char && match[1].length >= fence.length;
}

/** 解析containerprefix。 */
function parseContainerPrefix(raw: string): ContainerPrefix {
  const match = raw.match(
    /^([ ]{0,3})((?:>[ \t]?)*)((?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?)|(?:\d+[.)][ \t]+))?/,
  );
  if (!match) {
    return { linePrefix: "", continuationPrefix: "", body: raw };
  }
  const spaces = match[1] ?? "";
  const quotes = match[2] ?? "";
  const listMarker = match[3] ?? "";
  const linePrefix = spaces + quotes + listMarker;
  if (linePrefix.length === 0) {
    return { linePrefix: "", continuationPrefix: "", body: raw };
  }
  let continuationPrefix = spaces;
  if (quotes) {
    const depth = (quotes.match(/>/g) ?? []).length;
    continuationPrefix += "> ".repeat(depth);
  }
  if (listMarker) continuationPrefix += " ".repeat(listMarker.length);
  return {
    linePrefix,
    continuationPrefix,
    body: raw.slice(linePrefix.length),
  };
}

/** 查找inlinecodeend。 */
function findInlineCodeEnd(body: string, start: number): number {
  let runLength = 1;
  while (body[start + runLength] === "`") runLength += 1;
  const needle = "`".repeat(runLength);
  const closing = body.indexOf(needle, start + runLength);
  return closing >= 0 ? closing + runLength : -1;
}

/** 查找closingdoubledollar。 */
function findClosingDoubleDollar(body: string, start: number): number {
  for (let index = start; index < body.length; index += 1) {
    if (body[index] === "\\" && body[index + 1] === "$") {
      index += 1;
      continue;
    }
    if (body[index] === "$" && body[index + 1] === "$") return index;
  }
  return -1;
}

/** 处理scansegments。 */
function scanSegments(body: string): Segment[] {
  const segments: Segment[] = [];
  let text = "";
  let index = 0;
  while (index < body.length) {
    const char = body[index];
    if (char === "`") {
      const end = findInlineCodeEnd(body, index);
      if (end >= 0) {
        text += body.slice(index, end);
        index = end;
        continue;
      }
      text += char;
      index += 1;
      continue;
    }
    if (char === "\\" && body[index + 1] === "$") {
      text += "\\$";
      index += 2;
      continue;
    }
    if (char === "$" && body[index + 1] === "$") {
      const closing = findClosingDoubleDollar(body, index + 2);
      if (closing >= 0) {
        const content = body.slice(index + 2, closing);
        if (content.trim()) {
          if (text) {
            segments.push({ kind: "text", text, content: "" });
            text = "";
          }
          segments.push({ kind: "block", text: "", content });
          index = closing + 2;
          continue;
        }
        text += "\\$\\$" + body.slice(index + 2, closing) + "\\$\\$";
        index = closing + 2;
        continue;
      }
      text += "\\$\\$";
      index += 2;
      continue;
    }
    text += char;
    index += 1;
  }
  if (text) segments.push({ kind: "text", text, content: "" });
  return segments;
}

/** 裁剪right。 */
function trimRight(value: string): string {
  return value.replace(/[ \t]+$/, "");
}

/** 处理rewriteline。 */
function rewriteLine(raw: string, eol: string): string {
  const prefix = parseContainerPrefix(raw);
  const segments = scanSegments(prefix.body);
  if (!segments.some((segment) => segment.kind === "block")) {
    const reconstructed = segments.map((segment) => segment.text).join("");
    if (reconstructed === prefix.body) return raw + eol;
    return prefix.linePrefix + reconstructed + eol;
  }

  const output: string[] = [];
  let pendingText = "";
  let sawBlock = false;

  const flushText = (continuation: string) => {
    const value = trimRight(pendingText);
    if (!value.trim()) {
      pendingText = "";
      return;
    }
    output.push(continuation + value.replace(/^[ \t]+/, ""));
    pendingText = "";
  };

  for (const segment of segments) {
    if (segment.kind === "text") {
      pendingText += segment.text;
      continue;
    }
    const formula = segment.content.trim();
    const openPrefix = pendingText.trim() ? prefix.continuationPrefix : sawBlock ? prefix.continuationPrefix : prefix.linePrefix;
    flushText(sawBlock ? prefix.continuationPrefix : prefix.linePrefix);
    output.push(`${openPrefix}$$`);
    for (const line of formula.split(/\r?\n/)) {
      output.push(prefix.continuationPrefix + line.trim());
    }
    output.push(`${prefix.continuationPrefix}$$`);
    sawBlock = true;
  }
  flushText(sawBlock ? prefix.continuationPrefix : prefix.linePrefix);

  if (output.length === 0) return raw + eol;
  const separator = eol || "\n";
  return output.join(separator) + eol;
}

/** 判断是否standalonedelimiter。 */
function isStandaloneDelimiter(content: string): boolean {
  return parseContainerPrefix(content).body.trim() === "$$";
}

/** 判断是否包含laterdelimiter。 */
function hasLaterDelimiter(parts: LinePart[], start: number): boolean {
  for (let index = start + 1; index < parts.length; index += 1) {
    if (isStandaloneDelimiter(parts[index].content)) return true;
  }
  return false;
}

const LATEX_CMD_PATTERN =
  /\\(?:int|frac|sum|prod|sqrt|mathrm|mathbf|mathit|mathbb|mathcal|text|partial|alpha|beta|gamma|delta|theta|lambda|pi|sigma|omega|rho|mu|nu|phi|psi|xi|zeta|eta|cdot|times|div|pm|mp|le|ge|neq|approx|equiv|in|subset|cap|cup|forall|exists|nabla|infty|to|rightarrow|Leftarrow|Rightarrow|quad|qquad|begin|end|lim|log|ln|exp|sin|cos|tan|binom)/;

/** 处理maskregexspans。 */
function maskRegexSpans(
  source: string,
  pattern: RegExp,
  tokens: string[],
): string {
  return source.replace(pattern, (match) => {
    const id = `___SP_MASK_${tokens.length}___`;
    tokens.push(match);
    return id;
  });
}

/** 查找balancedbracket关闭。 */
function findBalancedBracketClose(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1];
      // `\left[` and `\right]` still pair symmetrically if matched; treat all `[`/`]` uniformly,
      // except escaped literal brackets `\[` / `\]` at top-level text won't start inside here.
      if (next === "[" || next === "]") {
        depth += next === "[" ? 1 : -1;
        i += 1;
        if (depth === 0) return i;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 处理rewritebarelatexbrackets。 */
function rewriteBareLatexBrackets(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    if (source[i] === "[") {
      const prevIsBackslash = i > 0 && source[i - 1] === "\\";
      const close = prevIsBackslash ? -1 : findBalancedBracketClose(source, i);
      if (close > i) {
        const inner = source.slice(i + 1, close);
        const isTask = inner === " " || inner === "x" || inner === "X";
        const isLink = source[close + 1] === "(";
        const hasMath = !isTask && !isLink && LATEX_CMD_PATTERN.test(inner);
        if (hasMath) {
          if (
            inner.includes("\n") ||
            inner.length > 50 ||
            inner.includes("\\qquad") ||
            inner.includes("=")
          ) {
            out += `\n\n$$\n${inner.trim()}\n$$\n\n`;
          } else {
            out += ` $${inner.trim()}$ `;
          }
          i = close + 1;
          continue;
        }
      }
    }
    out += source[i];
    i += 1;
  }
  return out;
}

/**
 * 将 LLM 常见的 LaTeX 定界符转换为 remark-math 可识别的格式：
 * 1. \[ ... \] -> $$ ... $$（兼容闭合符漏写反斜杠的 standalone `]` 块）
 * 2. \( ... \) -> $ ... $
 * 3. 先保护已转换和原有的 $$...$$ / $...$，再用平衡括号扫描兜底裸 `[ \int ... ]`
 */
export function preprocessLatexDelimiters(
  markdown: string,
  streaming = false,
): string {
  if (!markdown) return "";
  const masks: string[] = [];
  let masked = maskRegexSpans(markdown, /(```[\s\S]*?```|`[^`\n]+`)/g, masks);
  // 临时保护转义美元符号 \$，防止被误当作数学定界符掩码
  masked = maskRegexSpans(masked, /\\\$/g, masks);

  if (streaming) {
    const lastOpenBlock = masked.lastIndexOf("\\[");
    const lastCloseBlock = masked.lastIndexOf("\\]");
    if (lastOpenBlock > lastCloseBlock) {
      masked = masked + "\\]";
    }
    const lastOpenInline = masked.lastIndexOf("\\(");
    const lastCloseInline = masked.lastIndexOf("\\)");
    if (lastOpenInline > lastCloseInline) {
      masked = masked + "\\)";
    }
  }

  // 先掩码已存在的独立块级 $$...$$ 与含 LaTeX 命令的行内 $...$，避免其内部的 \[ / [ 被重复替换
  masked = maskRegexSpans(masked, /\$\$[\s\S]*?\$\$/g, masks);
  masked = maskRegexSpans(masked, /\$(?=[^$\s])(?:[^$\n\\]|\\.)*\\(?:[^$\n\\]|\\.)*\$/g, masks);

  // 1. 转换块级公式 \[ ... \] -> \n\n$$\n...\n$$\n\n
  masked = masked.replace(/\\\[([\s\S]*?)\\\]/g, (_, formula) => {
    const wrapped = `\n\n$$\n${formula.trim()}\n$$\n\n`;
    const id = `___SP_MASK_${masks.length}___`;
    masks.push(wrapped);
    return id;
  });

  // 1b. 兼容模型偶发漏掉 `\]` 反斜杠的情况：`\n\[\n...\n]\n`（含明确 LaTeX 命令）
  masked = masked.replace(/(^|\n)[ \t]*\\\[[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\](?=[ \t]*(?:[,.;:!?。，；：]|\r?\n|$))/g, (match, lead, formula) => {
    if (!LATEX_CMD_PATTERN.test(formula)) return match;
    const wrapped = `${lead}\n\n$$\n${formula.trim()}\n$$\n\n`;
    const id = `___SP_MASK_${masks.length}___`;
    masks.push(wrapped);
    return id;
  });

  // 2. 转换行内公式 \( ... \) -> $...$
  masked = masked.replace(/\\\(([\s\S]*?)\\\)/g, (_, formula) => {
    const wrapped = ` $${formula.trim()}$ `;
    const id = `___SP_MASK_${masks.length}___`;
    masks.push(wrapped);
    return id;
  });

  // 3. 兜底保护（平衡括号版）：仅处理未被保护的顶层裸 [ ... ]
  masked = rewriteBareLatexBrackets(masked);

  // 反向还原所有被掩码片段（按后入先出支持嵌套）
  for (let idx = masks.length - 1; idx >= 0; idx -= 1) {
    const token = `___SP_MASK_${idx}___`;
    if (masked.includes(token)) {
      masked = masked.split(token).join(masks[idx]);
    }
  }

  return masked;
}

/** 规范化数学公式Markdownresult。 */
export function normalizeMathMarkdownResult(
  markdown: string,
  options: MathNormalizeOptions = {},
): MathNormalizeResult {
  if (typeof markdown !== "string") return { markdown: "", degraded: false };
  try {
    const preprocessed = preprocessLatexDelimiters(markdown, options.streaming);
    const parts = splitKeepEol(preprocessed);
    let fence: Fence | null = null;
    let blockOpen = false;
    const output: string[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      const content = part.content;
      if (fence) {
        output.push(content + part.eol);
        if (isFenceClose(content, fence)) fence = null;
        continue;
      }
      const opening = parseFenceOpen(content);
      if (opening) {
        fence = opening;
        output.push(content + part.eol);
        continue;
      }
      if (blockOpen) {
        output.push(content + part.eol);
        if (isStandaloneDelimiter(content)) blockOpen = false;
        continue;
      }
      if (isStandaloneDelimiter(content)) {
        if (hasLaterDelimiter(parts, index)) {
          blockOpen = true;
          output.push(content + part.eol);
        } else {
          output.push(parseContainerPrefix(content).linePrefix + "\\$\\$" + part.eol);
        }
        continue;
      }
      output.push(rewriteLine(content, part.eol));
    }
    return { markdown: output.join(""), degraded: false };
  } catch {
    return { markdown, degraded: true };
  }
}

/** 规范化数学公式Markdown。 */
export function normalizeMathMarkdown(
  markdown: string,
  options: MathNormalizeOptions = {},
): string {
  return normalizeMathMarkdownResult(markdown, options).markdown;
}