import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const baseUrl = process.env.MOBILE_BASE_URL ?? "http://127.0.0.1:4001";
const output = path.resolve(
  process.env.MOBILE_PERF_DIR ?? path.join(repoRoot, "docs/evidence/mobile-upgrade/current"),
);
fs.mkdirSync(output, { recursive: true });

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  colorScheme: "light",
  locale: "zh-CN",
});
const page = await context.newPage();
await page.addInitScript(() => {
  window.__lcp = 0;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__lcp = Math.max(window.__lcp, entry.startTime);
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    /* browser without LCP entry type */
  }
});

const samples = [];
for (let index = 0; index < 3; index += 1) {
  const started = Date.now();
  await page.goto(`${baseUrl}/capture.html`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="start-capture"]', { timeout: 20000 });
  const interactiveMs = Date.now() - started;
  await page.waitForTimeout(300);
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paint = performance.getEntriesByType("paint");
    const fcp = paint.find((entry) => entry.name === "first-contentful-paint");
    return {
      domContentLoadedMs: nav?.domContentLoadedEventEnd ?? null,
      loadEventMs: nav?.loadEventEnd ?? null,
      fcpMs: fcp?.startTime ?? null,
      lcpMs: window.__lcp ?? null,
      domNodes: document.querySelectorAll("*").length,
    };
  });

  const tabStarted = Date.now();
  await page.locator('[data-nav-item-mobile="notes"]').click();
  await page.waitForSelector('[data-testid="notes-sessions"]', { timeout: 20000 });
  const tabSwitchMs = Date.now() - tabStarted;

  const dialogStarted = Date.now();
  await page.locator('[data-nav-item-mobile="capture"]').click();
  await page.waitForSelector('[data-testid="capture-quick-note"]', { timeout: 20000 });
  await page.getByTestId("capture-quick-note").click();
  await page.waitForSelector('[data-testid="quick-note-drawer"]', { timeout: 20000 });
  const dialogOpenMs = Date.now() - dialogStarted;
  await page.getByTestId("quick-note-close").click();

  samples.push({ interactiveMs, tabSwitchMs, dialogOpenMs, ...timing });
}

await browser.close();

const report = {
  generatedAt: new Date().toISOString(),
  environment: {
    baseUrl,
    viewport: { width: 390, height: 844 },
    browser: "Microsoft Edge headless (Playwright channel=msedge)",
    theme: "light",
    note: "浏览器窄视口与静态导出资源；不是 Android 设备冷启动或 APK 帧率。",
  },
  samples,
  median: {
    interactiveMs: median(samples.map((item) => item.interactiveMs)),
    tabSwitchMs: median(samples.map((item) => item.tabSwitchMs)),
    dialogOpenMs: median(samples.map((item) => item.dialogOpenMs)),
    fcpMs: median(samples.map((item) => item.fcpMs)),
    lcpMs: median(samples.map((item) => item.lcpMs)),
    domNodes: median(samples.map((item) => item.domNodes)),
  },
  max: {
    interactiveMs: Math.max(...samples.map((item) => item.interactiveMs)),
    tabSwitchMs: Math.max(...samples.map((item) => item.tabSwitchMs)),
    dialogOpenMs: Math.max(...samples.map((item) => item.dialogOpenMs)),
  },
};
fs.writeFileSync(path.join(output, "perf.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.median, null, 2));