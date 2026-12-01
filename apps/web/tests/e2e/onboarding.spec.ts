import { expect, test, type Page } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

async function mockWorkspace(page: Page, options?: { hasCourses?: boolean }) {
  const courses = options?.hasCourses
    ? [
        {
          id: "c-math",
          name: "高等数学（上）",
          color: "#2563eb",
          term: "2026秋",
          sessionCount: 0,
        },
      ]
    : [];

  await page.route("**/api/v1/courses**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(courses),
    });
  });

  await page.route("**/api/v1/sessions**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    });
  });

  await page.route("**/api/v1/timetable/current**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        currentWeek: 14,
        currentSlot: null,
        nextSlot: null,
        minutesToNext: null,
        todaySlots: [],
      }),
    });
  });

  await page.route("**/api/v1/device/handoff**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        dueFlashcardCount: 0,
        openHomeworkCount: 0,
        pendingReviewCount: 0,
      }),
    });
  });

  await page.route("**/api/v1/reports/weekly/current**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "wk-empty",
        weekKey: "2026-W47",
        dateRangeLabel: "11.16 - 11.22",
        recordingMinutes: 0,
        reviewCompletionRate: 0,
        weaknessChanges: { masteredCount: 0, addedCount: 0, remainingCount: 0 },
        showOnHome: false,
      }),
    });
  });

  await page.route("**/api/v1/settings/usage**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        period: "month",
        totalTokens: 0,
        estimatedCostCny: 0,
        estimatedCostUsd: 0,
      }),
    });
  });
}

async function assertHoleCoversTarget(page: Page, targetSelector: string) {
  const result = await page.evaluate((sel) => {
    const hole = document.querySelector<HTMLElement>('[data-testid="onboarding-spotlight-hole"]');
    const target = document.querySelector<HTMLElement>(sel);
    if (!hole || !target) return { ok: false, reason: "missing element" };
    const h = hole.getBoundingClientRect();
    const t = target.getBoundingClientRect();
    const shadow = getComputedStyle(hole).boxShadow || "";
    const covers =
      h.left <= t.left + 2 &&
      h.top <= t.top + 2 &&
      h.right >= t.right - 2 &&
      h.bottom >= t.bottom - 2;
    return {
      ok: covers && shadow.includes("9999px"),
      covers,
      hasDarkBackdrop: shadow.includes("9999px"),
      hole: { x: Math.round(h.x), y: Math.round(h.y), w: Math.round(h.width), h: Math.round(h.height) },
      target: { x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.width), h: Math.round(t.height) },
    };
  }, targetSelector);

  expect(result.ok, JSON.stringify(result)).toBe(true);
}

test.describe("首次打开全屏聚光灯漫游引导（跟随系统白/黑面板 + 动效提示 + 可跳过 + 设置重温）", () => {
  test("新用户首次打开自动聚光灯高亮 4 步核心入口：白天模式白色面板、暗黑模式暗黑面板、支持完成与设置页重温", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page);

    await page.addInitScript(() => {
      window.localStorage.removeItem("scholarpulse_onboarding_tour_done_v2");
      window.localStorage.removeItem("scholarpulse_onboarding_dismissed_v1");
      window.localStorage.setItem("scholarpulse-theme", "light");
    });

    await page.goto("/", { waitUntil: "networkidle" });

    // 1. 自动弹出全屏聚光灯引导（白天模式使用白色系列面板）
    const overlay = page.getByTestId("onboarding-spotlight-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute("data-step-id", "timetable");
    await expect(overlay).toHaveAttribute("data-tour-theme", "light");
    await expect(page.getByTestId("onboarding-step-counter")).toContainText("1 / 4");
    await expect(page.getByTestId("onboarding-skip-btn")).toBeVisible();
    await expect(page.getByTestId("onboarding-spotlight-pulse")).toBeVisible();
    await expect(page.getByTestId("onboarding-motion-cue")).toBeVisible();

    // 验证白天模式下浮卡面板为白色系列（rgba(255, 255, 255, ...)）
    const lightSurfaceBg = await page
      .getByTestId("onboarding-coachmark-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightSurfaceBg).toMatch(/255,\s*255,\s*255/);

    // 确认预览图加载完成 & 聚光灯精准框住「课表」入口且周围暗黑蒙层生效
    const previewImg = page.getByTestId("onboarding-step-preview-img");
    await expect(previewImg).toHaveAttribute("src", "/onboarding/step-1-timetable.png");
    await expect
      .poll(async () =>
        previewImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
      )
      .toBe(true);

    await page.waitForTimeout(380);
    await assertHoleCoversTarget(page, '[data-testid="home-timetable-link"]');

    // 零横向溢出 + 零原生 <select>
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      nativeSelects: document.querySelectorAll("select").length,
    }));
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(metrics.nativeSelects).toBe(0);

    await page.screenshot({ path: `${ARTIFACT_DIR}/onboarding-spotlight-step1-390.png` });

    // 2. 下一步 -> 第 2 步：聚光灯平滑移动至「课堂录音」主卡
    await page.getByTestId("onboarding-next-btn").click();
    await expect(overlay).toHaveAttribute("data-step-id", "capture");
    await expect(page.getByTestId("onboarding-step-counter")).toContainText("2 / 4");
    await expect(previewImg).toHaveAttribute("src", "/onboarding/step-2-capture.png");
    await page.waitForTimeout(420);
    await assertHoleCoversTarget(page, '[data-testid="home-capture-card"]');
    await page.screenshot({ path: `${ARTIFACT_DIR}/onboarding-spotlight-step2-390.png` });

    // 3. 下一步 -> 第 3 步：聚光灯移至底部 Dock「AI 助教」，浮卡自动翻至上方不遮挡
    await page.getByTestId("onboarding-next-btn").click();
    await expect(overlay).toHaveAttribute("data-step-id", "ai");
    await expect(page.getByTestId("onboarding-step-counter")).toContainText("3 / 4");
    await expect(previewImg).toHaveAttribute("src", "/onboarding/step-3-ai-organize.png");
    await page.waitForTimeout(420);
    await assertHoleCoversTarget(page, '[data-nav-item-mobile="agent"]');

    const cardAboveHole = await page.evaluate(() => {
      const card = document
        .querySelector<HTMLElement>('[data-testid="onboarding-coachmark-card"]')
        ?.getBoundingClientRect();
      const hole = document
        .querySelector<HTMLElement>('[data-testid="onboarding-spotlight-hole"]')
        ?.getBoundingClientRect();
      return Boolean(card && hole && card.bottom <= hole.top);
    });
    expect(cardAboveHole).toBe(true);
    await page.screenshot({ path: `${ARTIFACT_DIR}/onboarding-spotlight-step3-390.png` });

    // 4. 下一步 -> 第 4 步：聚光灯移至右上角「搜索」，「跳过引导」自动避让到左上角零重叠
    await page.getByTestId("onboarding-next-btn").click();
    await expect(overlay).toHaveAttribute("data-step-id", "search");
    await expect(page.getByTestId("onboarding-step-counter")).toContainText("4 / 4");
    await page.waitForTimeout(420);
    await assertHoleCoversTarget(page, '[data-testid="home-search-toggle"]');

    const skipNoOverlap = await page.evaluate(() => {
      const skip = document
        .querySelector<HTMLElement>('[data-testid="onboarding-skip-btn"]')
        ?.getBoundingClientRect();
      const hole = document
        .querySelector<HTMLElement>('[data-testid="onboarding-spotlight-hole"]')
        ?.getBoundingClientRect();
      return Boolean(skip && hole && skip.right < hole.left);
    });
    expect(skipNoOverlap).toBe(true);
    await page.screenshot({ path: `${ARTIFACT_DIR}/onboarding-spotlight-step4-390.png` });

    // 5. 深色模式下切换为暗黑系列面板并截深色图
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      window.localStorage.setItem("scholarpulse-theme", "dark");
    });
    await expect(overlay).toHaveAttribute("data-tour-theme", "dark");
    const darkSurfaceBg = await page
      .getByTestId("onboarding-coachmark-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkSurfaceBg).toMatch(/15,\s*23,\s*42/);

    await page.getByTestId("onboarding-dot-1").click();
    await page.waitForTimeout(420);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-onboarding-spotlight-390.png` });

    // 6. 点到最后一步并点「开始使用」结束引导，记住已完成状态，且首页与设置页不再出现重看入口
    await page.getByTestId("onboarding-dot-3").click();
    await page.getByTestId("onboarding-finish-btn").click();
    await expect(overlay).toBeHidden();

    const seenFlag = await page.evaluate(() =>
      window.localStorage.getItem("scholarpulse_onboarding_tour_done_v2"),
    );
    expect(seenFlag).toBe("1");

    await expect(page.getByTestId("home-replay-onboarding-btn")).toHaveCount(0);

    // 7. 前往「我的 (/settings)」确认不再显示「新手引导教程」入口
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-onboarding-btn")).toHaveCount(0);
  });

  test("默认跟随系统外观：系统浅色自动用白色面板，系统切换深色自动切暗黑面板", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page);

    await page.addInitScript(() => {
      window.localStorage.removeItem("scholarpulse-theme");
      window.localStorage.removeItem("scholarpulse_onboarding_tour_done_v2");
      window.localStorage.removeItem("scholarpulse_onboarding_dismissed_v1");
    });

    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/", { waitUntil: "networkidle" });

    const overlay = page.getByTestId("onboarding-spotlight-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute("data-tour-theme", "light");
    const lightBg = await page
      .getByTestId("onboarding-coachmark-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightBg).toMatch(/255,\s*255,\s*255/);

    // 系统切换为深色模式 -> 自动响应切换为暗黑系列面板
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(overlay).toHaveAttribute("data-tour-theme", "dark");
    const darkBg = await page
      .getByTestId("onboarding-coachmark-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkBg).toMatch(/15,\s*23,\s*42/);
  });

  test("首次打开点击顶部「跳过引导」立即退出且刷新后不再重复弹出", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page);

    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      window.localStorage.removeItem("scholarpulse_onboarding_tour_done_v2");
      window.localStorage.removeItem("scholarpulse_onboarding_dismissed_v1");
    });
    await page.reload({ waitUntil: "networkidle" });

    const overlay = page.getByTestId("onboarding-spotlight-overlay");
    await expect(overlay).toBeVisible();

    await page.getByTestId("onboarding-skip-btn").click();
    await expect(overlay).toBeHidden();

    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(450);
    await expect(overlay).toBeHidden();
    await expect(page.getByTestId("home-empty-sessions")).toBeVisible();
  });

  test("已有课程的老用户打开首页不会被打扰弹窗，且 /?tour=1 也不再触发引导", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page, { hasCourses: true });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(450);
    await expect(page.getByTestId("onboarding-spotlight-overlay")).toBeHidden();

    await page.goto("/?tour=1", { waitUntil: "networkidle" });
    await page.waitForTimeout(450);
    await expect(page.getByTestId("onboarding-spotlight-overlay")).toBeHidden();
  });
});
