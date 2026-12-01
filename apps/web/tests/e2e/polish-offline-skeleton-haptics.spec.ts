import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("首屏优化、骨架屏、触感震动与首页离线队列可见性", () => {
  test("首页与学习统计加载期间呈现骨架屏，断网时顶部展示离线提示与待上传队列计数", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // 1. 模拟慢速网络，确认首页最近记录优先展示骨架屏而非白屏
    await page.route("**/api/v1/sessions**", async (route) => {
      await new Promise((r) => setTimeout(r, 450));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "s-skel-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            title: "拉格朗日中值定理精讲",
            sessionMode: "lecture",
            noteBlockCount: 6,
            audioSegmentCount: 10,
            needsReviewCount: 0,
            createdAt: "2026-11-28T03:00:00Z",
          },
        ]),
      });
    });

    await page.route("**/api/v1/courses**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ id: "c-math", name: "高等数学（上）", color: "#2563eb", sessionCount: 1 }]),
      });
    });

    await page.route("**/api/v1/timetable/current**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ currentWeek: 14, currentSlot: null, nextSlot: null, todaySlots: [] }),
      });
    });

    await page.route("**/api/v1/device/handoff**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ dueFlashcardCount: 2, openHomeworkCount: 1, pendingReviewCount: 0 }),
      });
    });

    await page.route("**/api/v1/reports/weekly/current**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "wk-1", showOnHome: false }),
      });
    });

    await page.addInitScript(() => {
      window.localStorage.setItem("scholarpulse-theme", "light");
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const skeleton = page.getByTestId("home-sessions-skeleton");
    await expect(skeleton).toBeVisible();
    await page.screenshot({ path: `${ARTIFACT_DIR}/home-skeleton-390.png` });

    // 数据返回后骨架屏无缝切换为真实记录
    await expect(page.getByText("拉格朗日中值定理精讲")).toBeVisible();
    await expect(skeleton).toBeHidden();

    // 2. 注入 2 条待上传离线队列项（在 IndexedDB Dexie "scholarpulse" 数据库 outbox）并切换到离线状态
    await page.waitForTimeout(500); // wait for lazy OfflineStatusBanner Dexie initialization
    await page.evaluate(async () => {
      const req = indexedDB.open("scholarpulse");
      await new Promise<void>((resolve) => {
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("queue")) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction("queue", "readwrite");
          const store = tx.objectStore("queue");
          store.put({
            idempotencyKey: "e2e-pending-1",
            sessionId: "s-skel-1",
            kind: "audio",
            endpoint: "/sessions/s-skel-1/audio-chunk",
            payload: {},
            status: "pending",
            attempts: 0,
            createdAt: Date.now(),
          });
          store.put({
            idempotencyKey: "e2e-pending-2",
            sessionId: "s-skel-1",
            kind: "photo",
            endpoint: "/sessions/s-skel-1/snapshot",
            payload: {},
            status: "pending",
            attempts: 0,
            createdAt: Date.now() + 1,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        };
        req.onerror = () => resolve();
      });
    });

    // 切换离线，触发首页顶部离线状态与待上传队列条
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));

    const offlineBanner = page.getByTestId("home-offline-banner");
    await expect(offlineBanner).toBeVisible();
    await expect(offlineBanner).toContainText("当前已离线");
    await expect(page.getByTestId("home-offline-queue-badge")).toContainText("待上传 2 条");

    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      nativeSelects: document.querySelectorAll("select").length,
    }));
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(metrics.nativeSelects).toBe(0);

    await page.screenshot({ path: `${ARTIFACT_DIR}/home-offline-390.png` });

    // 深色模式确认离线提示条对比度
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      window.localStorage.setItem("scholarpulse-theme", "dark");
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-home-offline-390.png` });

    // 恢复联网后变为「待上传队列 2 条 + 立即同步」提示条
    await context.setOffline(false);
    await page.evaluate(() => {
      document.documentElement.classList.remove("dark");
      window.dispatchEvent(new Event("online"));
    });
    await expect(offlineBanner).toBeHidden();
  });

  test("完成番茄钟打卡触发系统触感震动反馈（navigator.vibrate）", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.addInitScript(() => {
      (window as unknown as { __vibrateCalls: unknown[] }).__vibrateCalls = [];
      Object.defineProperty(navigator, "vibrate", {
        configurable: true,
        writable: true,
        value: (pattern: unknown) => {
          (window as unknown as { __vibrateCalls: unknown[] }).__vibrateCalls.push(pattern);
          return true;
        },
      });
      window.localStorage.removeItem("scholarpulse_focus_timer_v1");
    });

    await page.route("**/api/v1/focus/summary**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          todayMinutes: 0,
          todayPomodoros: 0,
          weekMinutes: 0,
          weekPomodoros: 0,
          totalMinutes: 0,
          totalSessions: 0,
          completedPomodoros: 0,
          streakDays: 0,
          dailyBreakdown: [],
          courseBreakdown: [],
          recentSessions: [],
        }),
      });
    });

    await page.route("**/api/v1/focus/sessions**", async (route) => {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "f-hap-1",
          courseName: "自主复习",
          mode: "pomodoro",
          label: "标准番茄",
          plannedMinutes: 25,
          durationSeconds: 1500,
          durationMinutes: 25,
          completed: true,
          source: "review",
          startedAt: "2026-11-28T03:00:00Z",
          endedAt: "2026-11-28T03:25:00Z",
        }),
      });
    });

    await page.route("**/api/v1/flashcards**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });

    await page.route("**/api/v1/sessions**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });

    await page.goto("/review?focus=1", { waitUntil: "networkidle" });
    await page.getByTestId("focus-toggle-btn").click();
    await page.getByTestId("focus-complete-btn").click();
    await expect(page.getByTestId("focus-toast")).toContainText("已记录 25 分钟");

    const calls = await page.evaluate(
      () => (window as unknown as { __vibrateCalls: unknown[] }).__vibrateCalls,
    );
    expect(calls.length).toBeGreaterThanOrEqual(2);
    // Contains light tap (10) and success double-pulse ([12, 36, 18])
    expect(calls).toContain(10);
    expect(calls).toContainEqual([12, 36, 18]);
  });
});
