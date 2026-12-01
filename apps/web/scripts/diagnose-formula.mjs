import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const api = process.env.API_BASE ?? "http://127.0.0.1:8000";
const sessions = await (await fetch(`${api}/api/v1/sessions`)).json();
const sessionId = sessions[0]?.id;
if (!sessionId) throw new Error("no session");

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
await page.goto(`${base}/session/${sessionId}`, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="review-note"]', { timeout: 20000 });
await page.waitForTimeout(500);

const report = await page.evaluate(() => {
  const katex = [...document.querySelectorAll(".katex")];
  const displays = [...document.querySelectorAll(".katex-display")];
  const errors = [...document.querySelectorAll(".katex-error")];
  const notes = [...document.querySelectorAll('[data-testid="review-note"]')];
  return {
    katexCount: katex.length,
    displayCount: displays.length,
    errorCount: errors.length,
    errors: errors.map((element) => element.textContent),
    samples: katex.slice(0, 6).map((element) => {
      const style = getComputedStyle(element);
      return {
        text: element.textContent?.slice(0, 100),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        color: style.color,
        whiteSpace: style.whiteSpace,
      };
    }),
    displays: displays.map((element) => {
      const style = getComputedStyle(element);
      return {
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        overflowX: style.overflowX,
        text: element.textContent?.slice(0, 100),
      };
    }),
    fonts: {
      katexMain: document.fonts.check("16px KaTeX_Main"),
      katexSize1: document.fonts.check("16px KaTeX_Size1"),
      times: document.fonts.check('16px "Times New Roman"'),
    },
    bodyFont: getComputedStyle(document.body).fontFamily,
    noteHasRawDollar: notes.filter((note) => /\$\$|\$[A-Za-z\\]/.test(note.textContent ?? ""))
      .length,
    noteCount: notes.length,
    noteKatex: notes.map((note) => note.querySelectorAll(".katex").length),
  };
});

console.log(JSON.stringify(report, null, 2));
await page.locator('[data-testid="review-note"]').first().screenshot({
  path: "../../artifacts/formula-before.png",
});
await page.locator('[data-testid="review-note"]').nth(1).screenshot({
  path: "../../artifacts/formula-before-2.png",
});
await browser.close();