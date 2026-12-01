import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const baseUrl = process.env.MOBILE_BASE_URL ?? "http://127.0.0.1:4001";
const apiBase = process.env.MOBILE_API_BASE ?? "http://127.0.0.1:8000";
const output = path.resolve(
  process.env.MOBILE_SCREEN_DIR ?? path.join(repoRoot, "docs/evidence/mobile-upgrade/current"),
);
const widths = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
];

fs.mkdirSync(output, { recursive: true });

const health = await fetch(`${apiBase}/api/v1/health`).catch(() => null);
if (!health?.ok) {
  console.error(`API not reachable at ${apiBase}/api/v1/health; start it with host 0.0.0.0 first.`);
  process.exit(1);
}
const sessionsResponse = await fetch(`${apiBase}/api/v1/sessions`);
const sessions = sessionsResponse.ok ? await sessionsResponse.json() : [];
const sessionId = Array.isArray(sessions) && sessions.length > 0 ? sessions[0].id : null;
if (!sessionId) {
  console.error("No sessions found; seed demo data first.");
  process.exit(1);
}

const pages = [
  { key: "capture", path: "/capture.html", ready: '[data-testid="capture-context"]' },
  { key: "notes", path: "/notes.html", ready: '[data-testid="notes-sessions"]' },
  { key: "session", path: `/session/?id=${encodeURIComponent(sessionId)}`, ready: '[data-testid="review-note"]' },
  { key: "review", path: "/review.html", ready: '[data-testid="review-generate"]' },
  { key: "settings", path: "/settings.html", ready: '[data-testid="settings-theme"]' },
  { key: "workspace", path: `/workspace.html?sessionId=${encodeURIComponent(sessionId)}`, ready: '[data-testid="graph-concept-list"]' },
];

const browser = await chromium.launch({ channel: "msedge", headless: true });
const matrix = [];
const consoleErrors = [];

for (const theme of ["light", "dark"]) {
  for (const size of widths) {
    const context = await browser.newContext({
      viewport: size,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      colorScheme: theme,
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
    });
    await context.addInitScript((mode) => {
      localStorage.setItem("scholarpulse-theme", mode);
    }, theme);
    const page = await context.newPage();
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`${theme}/${size.width}: ${message.text()}`);
    });
    page.on("pageerror", (error) => consoleErrors.push(`${theme}/${size.width}: ${error.message}`));

    for (const entry of pages) {
      await page.goto(`${baseUrl}${entry.path}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(entry.ready, { timeout: 20000 }).catch(() => null);
      await page.waitForTimeout(400);
      const file = `${entry.key}__${size.width}x${size.height}__${theme}.png`;
      await page.screenshot({ path: path.join(output, file), fullPage: false });
      matrix.push({
        page: entry.key,
        path: entry.path,
        width: size.width,
        height: size.height,
        theme,
        screenshot: file,
        url: page.url(),
      });
    }
    await context.close();
  }
}

const narrowContext = await browser.newContext({
  viewport: { width: 320, height: 720 },
  isMobile: true,
  hasTouch: true,
  colorScheme: "light",
  locale: "zh-CN",
});
await narrowContext.addInitScript(() => localStorage.setItem("scholarpulse-theme", "light"));
const narrow = await narrowContext.newPage();
await narrow.goto(`${baseUrl}/capture.html`, { waitUntil: "domcontentloaded" });
await narrow.waitForSelector('[data-testid="capture-context"]', { timeout: 20000 }).catch(() => null);
await narrow.waitForTimeout(400);
const narrowFile = "capture__320x720__light.png";
await narrow.screenshot({ path: path.join(output, narrowFile), fullPage: false });
matrix.push({ page: "capture", path: "/capture.html", width: 320, height: 720, theme: "light", screenshot: narrowFile, url: narrow.url() });
await narrowContext.close();

await browser.close();

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  apiBase,
  sessionId,
  mode: "static export served with scripts/serve_static.mjs",
  viewports: widths,
  screenshots: matrix,
  consoleErrors,
  note: "这些是窄视口 Web 截图，用于布局与主题证据；Android 真机截图/录屏需设备验证。",
};
fs.writeFileSync(path.join(output, "matrix.json"), JSON.stringify(report, null, 2));
console.log(`Captured ${matrix.length} screenshots into ${output}`);
if (consoleErrors.length > 0) {
  console.warn(`Console errors: ${consoleErrors.length}`);
  process.exitCode = 2;
}