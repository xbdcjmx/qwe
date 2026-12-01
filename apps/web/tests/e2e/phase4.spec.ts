import { expect, test, type Page } from "@playwright/test";

import { phase4Fixtures, phase4Routes } from "../fixtures/contracts.fixtures";

const API_BASE = "http://127.0.0.1:8000";
const SESSION_ID = "sess-phase4-fixture";

const PNG_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const pageErrors: string[] = [];
const consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
});

test.afterEach(() => {
  const errors = [...pageErrors];
  // 用例 7 刻意注入 422，浏览器自身会记录一条资源加载失败日志；
  // 应用层仍不得产生任何 console.error，因此仅排除该条浏览器网络日志。
  const logs = consoleErrors.filter(
    (line) => !/Failed to load resource: the server responded with a status of 422/.test(line),
  );
  pageErrors.length = 0;
  consoleErrors.length = 0;
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  expect(logs, `console errors:\n${logs.join("\n")}`).toEqual([]);
});

test.beforeAll(async ({ request }) => {
  const health = await request.get(`${API_BASE}/api/v1/health`).catch(() => null);
  const fallback = health?.ok() ? health : await request.get(`${API_BASE}/api/health`).catch(() => null);
  if (!fallback || !fallback.ok()) {
    throw new Error(
      "Phase 4 门禁要求 API 可达。请先启动后端：python -m uvicorn main:app --app-dir apps/api --port 8000",
    );
  }
  const web = await request.get("http://127.0.0.1:3000/").catch(() => null);
  if (!web || !web.ok()) {
    throw new Error("Phase 4 门禁要求 Web 可达。请先启动前端：npm --prefix apps/web run dev");
  }
});

async function mockSessions(page: Page, summary = phase4Fixtures.sessionSummary): Promise<void> {
  await page.route(phase4Routes.sessions, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([summary]),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(summary),
    });
  });
  await page.route(/\/api\/(v1\/)?sessions\/[^/]+\/doubt-markers$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
}

async function mockDetail(page: Page): Promise<void> {
  await page.route(phase4Routes.sessionDetail, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(phase4Fixtures.sessionDetail),
    });
  });
}

async function mockMedia(page: Page): Promise<void> {
  await page.route(/\/media\/[^?]+/, async (route) => {
    await route.fulfill({ status: 200, contentType: "image/png", body: PNG_PIXEL });
  });
}

async function mockGraph(page: Page): Promise<void> {
  await page.route(phase4Routes.graph, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(phase4Fixtures.graph),
    });
  });
}

async function expectNoOverflow(page: Page, label: string): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
      message: `horizontal overflow on ${label}`,
      timeout: 8000,
    })
    .toBeLessThanOrEqual(2);
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("phone: three primary actions visible without overflow", async ({ page }) => {
    await mockSessions(page);
    await page.goto("/capture");

    const start = page.getByTestId("start-capture");
    const photo = page.getByTestId("capture-photo");
    const doubt = page.getByTestId("doubt-button");

    await expect(start).toBeVisible();
    await expect(photo).toBeVisible();
    await expect(doubt).toBeVisible();
    await expect(start).toBeEnabled();

    for (const [name, locator] of [
      ["开始采集", start],
      ["拍板书", photo],
      ["标记疑问", doubt],
    ] as const) {
      const box = await locator.boundingBox();
      expect(box, `${name} 应有布局盒`).not.toBeNull();
      expect(box!.y + box!.height, `${name} 必须在首屏内`).toBeLessThanOrEqual(844);
      expect(box!.x + box!.width, `${name} 不得横向溢出`).toBeLessThanOrEqual(392);
    }

    await expectNoOverflow(page, "phone /capture");
    await expect(page.getByTestId("offline-badge")).toBeVisible();
    await expect(page.getByTestId("offline-badge")).toContainText("待同步");
  });
});

test.describe("tablet", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

  test("tablet: split panes both visible and nav reachable", async ({ page }) => {
    await mockSessions(page);
    await mockDetail(page);
    await mockMedia(page);
    await page.goto(`/session/${SESSION_ID}`);

    const left = page.getByTestId("review-left-pane");
    const right = page.getByTestId("review-right-pane");
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();

    const leftBox = await left.boundingBox();
    const rightBox = await right.boundingBox();
    expect(leftBox).not.toBeNull();
    expect(rightBox).not.toBeNull();
    expect(leftBox!.y, "左栏应在首屏").toBeLessThan(768);
    expect(rightBox!.y, "右栏应在首屏").toBeLessThan(768);
    expect(rightBox!.x, "右栏应在左栏右侧").toBeGreaterThan(leftBox!.x + 80);

    const navItems = page.locator("[data-nav-item]");
    await expect(navItems).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      const item = navItems.nth(index);
      await expect(item).toBeVisible();
      await expect(item).toBeEnabled();
      expect(await item.getAttribute("href")).toBeTruthy();
    }

    await expectNoOverflow(page, "tablet /session");
  });

  test("tablet: stylus pressure changes stroke width and persists", async ({ page }) => {
    await mockSessions(page);
    await mockDetail(page);
    await mockMedia(page);
    await page.goto(`/session/${SESSION_ID}`);

    await page.getByTestId("open-stylus").first().click();
    const surface = page.getByTestId("stylus-surface");
    await expect(surface).toBeVisible();
    await expect(page.getByTestId("stylus-canvas")).toHaveAttribute("data-dirty", "false");

    const draw = async (pressure: number, y: number) => {
      await page.evaluate(
        ({ pressure: value, y: top }) => {
          const canvas = document.querySelector('[data-testid="stylus-surface"]') as HTMLCanvasElement;
          const rect = canvas.getBoundingClientRect();
          const fire = (type: string, x: number, yPos: number) => {
            canvas.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: 11,
                pointerType: "pen",
                isPrimary: true,
                pressure: value,
                buttons: 1,
                clientX: rect.left + x,
                clientY: rect.top + yPos,
              }),
            );
          };
          fire("pointerdown", 40, top);
          fire("pointermove", 96, top + 18);
          fire("pointerup", 96, top + 18);
        },
        { pressure, y },
      );
    };

    await draw(0.1, 30);
    await draw(0.9, 90);

    const summaryRaw = await surface.getAttribute("data-strokes");
    const strokes = JSON.parse(summaryRaw || "[]") as Array<{ width: number; points: number }>;
    expect(strokes.length, "应记录两笔").toBe(2);
    expect(strokes[0].points).toBeGreaterThan(1);
    expect(strokes[0].width).toBeLessThan(1.5);
    expect(strokes[1].width).toBeGreaterThan(2.5);
    expect(strokes[1].width - strokes[0].width).toBeGreaterThan(1);

    await expect(page.getByTestId("stylus-canvas")).toHaveAttribute("data-dirty", "true");
    await page.getByRole("button", { name: "保存批注" }).click();
    await expect(page.getByTestId("stylus-canvas")).toHaveAttribute("data-dirty", "false");

    await page.reload();
    await page.getByTestId("open-stylus").first().click();
    const restoredSurface = page.getByTestId("stylus-surface");
    await expect(restoredSurface).toHaveAttribute("data-loaded", "true");
    const restoredRaw = await restoredSurface.getAttribute("data-strokes");
    const restored = JSON.parse(restoredRaw || "[]") as Array<{ width: number; points: number }>;
    expect(restored.length, "刷新后笔迹应恢复").toBe(2);
    expect(restored[0].width).toBeCloseTo(strokes[0].width, 2);
    expect(restored[1].width).toBeCloseTo(strokes[1].width, 2);
  });

  test("tablet: audit panel read-only does not mutate content", async ({ page }) => {
    await mockSessions(page);
    await mockDetail(page);
    await mockMedia(page);

    let patchedBody = "";
    await page.route(phase4Routes.auditPost, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(phase4Fixtures.audit),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(phase4Fixtures.audit),
      });
    });

    await page.route(phase4Routes.notePatch, async (route) => {
      patchedBody = route.request().postData() ?? "";
      const updated = {
        ...phase4Fixtures.sessionDetail.noteBlocks[0],
        needsReview: false,
        userVerified: true,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          noteBlock: updated,
          correctionId: "corr-phase4",
          reembedded: true,
          knowledgeEdgesUpdated: 0,
          warnings: [],
        }),
      });
    });

    await page.goto(`/session/${SESSION_ID}`);
    await page.getByTestId("open-review-drawer").first().click();

    const drawer = page.getByTestId("correction-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("audit-verdict")).toContainText("矛盾");
    await expect(page.getByTestId("audit-readonly")).toContainText("只读");
    await expect(page.getByTestId("audit-reasoning")).toContainText("双模型比对");
    await expect(page.getByTestId("audit-missing")).toContainText("仅单通道证据");
    await expect(page.getByTestId("audit-model")).toContainText("deepseek-v4-pro");

    const original = phase4Fixtures.sessionDetail.noteBlocks[0].contentMd;
    const contentBefore = await drawer.locator("textarea").first().inputValue();
    expect(contentBefore).toBe(original);

    await page.getByTestId("audit-accept").click();
    await expect(page.getByTestId("audit-accepted")).toHaveText("已核对");

    const contentAfter = await drawer.locator("textarea").first().inputValue();
    expect(contentAfter, "接受审计不得改写正文").toBe(original);
    expect(JSON.parse(patchedBody).correctedText, "接受请求必须提交原文").toBe(original);
    await expect(
      page.locator(`article[data-block-id="nb-phase4"]`),
    ).toHaveAttribute("data-needs-review", "false");
    await expect(page.locator(`article[data-block-id="nb-phase4"]`)).toContainText("已核对");
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("desktop: knowledge graph renders five relation colors", async ({ page }) => {
    await mockSessions(page);
    await mockGraph(page);
    await page.goto("/workspace");

    const legend = page.getByTestId("graph-legend");
    await expect(legend).toBeVisible();
    await expect(page.getByTestId("knowledge-graph")).toHaveAttribute("data-legacy-count", "1");

    const relations = ["prerequisite_of", "derives_from", "contrasts_with", "analogy_to", "applies_to"];
    const colors: string[] = [];
    for (const relation of relations) {
      const item = legend.locator(`[data-relation="${relation}"]`);
      await expect(item).toBeVisible();
      const color = await item.getAttribute("data-relation-color");
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      colors.push(color as string);
    }
    expect(new Set(colors).size, "五类关系必须使用五种可辨颜色").toBe(5);

    const legacy = legend.locator('[data-relation="legacy"]');
    await expect(legacy).toBeVisible();
    await expect(legacy).toContainText("只读");
    expect(colors).not.toContain(await legacy.getAttribute("data-relation-color"));

    await expectNoOverflow(page, "desktop /workspace");
  });

  test("desktop: citation pill jumps to audio or slide target", async ({ page }) => {
    await mockSessions(page);
    await mockGraph(page);
    await mockDetail(page);
    await mockMedia(page);
    await page.route(phase4Routes.ragStream, async (route) => {
      await route.fulfill({
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
        body: phase4Fixtures.ragFrames,
      });
    });

    await page.goto("/workspace");
    await page.getByTestId("rag-question").fill("梯度方向为什么是最速上升方向？");
    await page.getByTestId("rag-submit").click();

    const citations = page.getByTestId("rag-citation");
    await expect(citations).toHaveCount(2, { timeout: 15000 });

    await citations.first().click();
    await expect(page.getByTestId("rag-unresolved")).toContainText("证据缺失");

    await citations.nth(1).click();
    await page.waitForURL(new RegExp(`/session/${SESSION_ID}\\?ppt=3`), { timeout: 15000 });
    await expect(page.getByTestId("active-slide")).toContainText("Slide 3");
    await expect(page.getByTestId("location-notice")).toContainText("Slide 3");
  });

  test("desktop: grounding failure shows evidence-insufficient card", async ({ page }) => {
    await mockSessions(page);
    await mockGraph(page);
    await page.route(phase4Routes.ragStream, async (route) => {
      await route.fulfill({
        status: 422,
        headers: {
          "Content-Type": "application/problem+json",
          "X-Request-ID": "req-grounding-phase4",
        },
        body: JSON.stringify({
          type: "about:blank",
          title: "证据不足",
          status: 422,
          detail: "证据不足，无法生成可验证回答。",
          errorCode: "CITATION_GROUNDING_FAILED",
          requestId: "req-grounding-phase4",
        }),
      });
    });

    await page.goto("/workspace");
    await page.getByTestId("rag-question").fill("有证据支持这个结论吗？");
    await page.getByTestId("rag-submit").click();

    const card = page.getByTestId("rag-grounding-card");
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText("证据不足");
    await expect(page.getByTestId("rag-answer-body")).toHaveCount(0);
  });
});