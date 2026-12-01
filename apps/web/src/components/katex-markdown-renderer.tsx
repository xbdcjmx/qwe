"use client";

import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "@/app/katex-woff2.css";

/**
 * 按需加载的 KaTeX + Markdown 渲染器（显式关闭 trust 以防御原型链污染绕过）。
 */
export function KatexMarkdownRenderer({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[
        [
          rehypeKatex,
          {
            throwOnError: false,
            strict: "ignore",
            trust: false,
            errorColor: "rgb(var(--ember))",
          },
        ],
      ]}
    >
      {markdown}
    </ReactMarkdown>
  );
}
