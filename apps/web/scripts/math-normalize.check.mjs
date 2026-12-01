import fs from "node:fs";
import { normalizeMathMarkdown } from "../src/lib/math-normalize.ts";

const vectors = JSON.parse(
  fs.readFileSync(new URL("../../../data/math-normalize-cases.json", import.meta.url), "utf8"),
);
const cases = vectors.cases;

function firstDifference(expected, actual) {
  const length = Math.min(expected.length, actual.length);
  for (let index = 0; index < length; index += 1) {
    if (expected[index] !== actual[index]) return index;
  }
  return length;
}

let failures = 0;
for (const item of cases) {
  const actual = normalizeMathMarkdown(item.input);
  if (actual !== item.expectNormalized) {
    failures += 1;
    const at = firstDifference(item.expectNormalized, actual);
    console.error(
      `FAIL ${item.id} @${at}\nexpected=${JSON.stringify(item.expectNormalized.slice(Math.max(0, at - 20), at + 20))}\nactual  =${JSON.stringify(actual.slice(Math.max(0, at - 20), at + 20))}`,
    );
    continue;
  }
  const second = normalizeMathMarkdown(actual);
  if (second !== actual) {
    failures += 1;
    console.error(`FAIL ${item.id} not idempotent`);
  }
}

const streamingInput = "前文 $$a+b$$ 结尾 $$";
const streamingOutput = normalizeMathMarkdown(streamingInput, { streaming: true });
if (!streamingOutput.includes("$$\na+b\n$$") || streamingOutput.endsWith("\n$$")) {
  failures += 1;
  console.error(`FAIL streaming strategy: ${JSON.stringify(streamingOutput)}`);
}

// Nested \left[...\right] inside \[...\] and $$...$$ must stay intact and not corrupt brackets.
const liCriterionBracket = "此外还有 Li 判据：定义\n\\[\n\\lambda_n=\\sum_{\\rho}\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]\n\\]\n,";
const liNorm1 = normalizeMathMarkdown(liCriterionBracket);
if (!liNorm1.includes("\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]") || liNorm1.includes("\\left $")) {
  failures += 1;
  console.error(`FAIL liCriterionBracket: ${JSON.stringify(liNorm1)}`);
}
const liCriterionDollar = "$$\n\\lambda_n=\\sum_{\\rho}\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]\n$$";
if (normalizeMathMarkdown(liCriterionDollar) !== liCriterionDollar) {
  failures += 1;
  console.error(`FAIL liCriterionDollar mutated: ${JSON.stringify(normalizeMathMarkdown(liCriterionDollar))}`);
}
const liCriterionMissingSlash = "此外还有 Li 判据：定义\n\\[\n\\lambda_n=\\sum_{\\rho}\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]\n]\n,";
const liNorm2 = normalizeMathMarkdown(liCriterionMissingSlash);
if (!liNorm2.includes("\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]") || liNorm2.includes("\n\\\n")) {
  failures += 1;
  console.error(`FAIL liCriterionMissingSlash: ${JSON.stringify(liNorm2)}`);
}

const sample =
  "**梯度** 与 **偏导数**：$$\\nabla L = \\left(\\frac{\\partial L}{\\partial w_1}, \\ldots\\right)$$\n\n" +
  "学习率 $\\eta$ 过大时震荡；代码 `$$not-math$$` 保持。\n";
const big = sample.repeat(Math.ceil(10_000 / sample.length)).slice(0, 10_000);
const timings = [];
for (let round = 0; round < 30; round += 1) {
  const started = performance.now();
  normalizeMathMarkdown(big);
  timings.push(performance.now() - started);
}
for (let round = 0; round < 200; round += 1) {
  const started = performance.now();
  normalizeMathMarkdown(big);
  timings.push(performance.now() - started);
}
timings.sort((left, right) => left - right);
const p50 = timings[Math.floor(timings.length * 0.5)];
const p95 = timings[Math.floor(timings.length * 0.95)];
if (p95 > 5) {
  failures += 1;
  console.error(`FAIL performance p95=${p95.toFixed(3)}ms > 5ms`);
}

if (failures > 0) {
  console.error(`math normalization checks failed: ${failures}`);
  process.exit(1);
}
console.log(
  `math normalization OK: ${cases.length} vectors, idempotent, streaming guard, 10k p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms`,
);