/**
 * 条件构建入口（Phase 4 / 4.6.2）。
 *
 * Next 15 要求 `output:"export"` 与 `dynamicParams:false` 同时出现，且页面配置
 * 必须是**字面量**（不支持条件表达式）。为了同时满足：
 *   1. 导出构建（CAPACITOR_BUILD=1）→ dynamicParams=false，`next build` 才能 export；
 *   2. Web 生产构建 → dynamicParams=true，`/session/{任意id}` 保持可达；
 * 构建前按环境写入字面量，构建结束（无论成功失败）恢复 Web 默认值，工作树不残留差异。
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const webRoot = path.resolve(here, "..");
const pagePaths = [
  path.join(webRoot, "src", "app", "session", "[id]", "page.tsx"),
  path.join(webRoot, "src", "app", "report", "[courseId]", "page.tsx"),
  path.join(webRoot, "src", "app", "share", "meeting", "[token]", "page.tsx"),
];
const nextBin = require.resolve("next/dist/bin/next");

const isCapacitor = process.env.CAPACITOR_BUILD === "1";
const pattern = /export const dynamicParams = (?:true|false);/;
const originals = new Map();

for (const pagePath of pagePaths) {
  const original = readFileSync(pagePath, "utf8");
  if (!pattern.test(original)) {
    throw new Error(`未找到 dynamicParams 配置字面量，请检查 ${pagePath}`);
  }
  originals.set(pagePath, original);
  const patched = original.replace(
    pattern,
    `export const dynamicParams = ${isCapacitor ? "false" : "true"};`,
  );
  writeFileSync(pagePath, patched);
}

try {
  const result = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: webRoot,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) throw result.error;
  process.exitCode = typeof result.status === "number" ? result.status : 1;
} finally {
  for (const [pagePath, original] of originals) {
    writeFileSync(pagePath, original);
  }
}