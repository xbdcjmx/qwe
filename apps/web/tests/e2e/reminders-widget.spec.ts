import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Class & Deadline Reminders + Android Desktop Widget", () => {
  test("390px reminders & widget center syncs native alarms, widget snapshot, pin request, and test notification", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let prefs = {
      enabled: true,
      classReminderEnabled: true,
      classLeadMinutes: 15,
      homeworkReminderEnabled: true,
      homeworkLeadHours: 12,
      reviewReminderEnabled: true,
      reviewDailyTime: "20:30",
      quietHoursEnabled: false,
      quietStart: "23:00",
      quietEnd: "07:00",
    };

    const buildFeed = () => ({
      preferences: prefs,
      widgetSnapshot: {
        weekLabel: "周六 · 第14周",
        status: "upcoming",
        headline: "下节 · 线性代数",
        subline: "10:00-11:40 · 主楼 A-204",
        countdownLabel: "35 分钟后",
        primaryRoute: "/capture?slotId=slot-la-1",
        courseId: "c-la",
        slotId: "slot-la-1",
        dueFlashcardCount: 12,
        openHomeworkCount: 3,
        pendingReviewCount: 2,
        todayClassCount: 3,
        updatedAt: "2026-11-28T09:25:00+08:00",
      },
      reminders: prefs.enabled
        ? [
            {
              id: "class:slot-la-1:2026-11-28",
              kind: "class",
              title: "即将上课 · 线性代数",
              body: `${prefs.classLeadMinutes} 分钟后上课（10:00-11:40） · 主楼 A-204`,
              triggerAtMs: Date.now() + 20 * 60 * 1000,
              triggerAtIso: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
              courseName: "线性代数",
              route: "/capture?slotId=slot-la-1",
            },
            {
              id: "hw:ev-1:12h",
              kind: "homework",
              title: "作业截止提醒 · 概率论",
              body: `「第 5 章贝叶斯习题」将于 11-29 22:00 截止（提前 ${prefs.homeworkLeadHours} 小时）`,
              triggerAtMs: Date.now() + 6 * 3600 * 1000,
              triggerAtIso: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
              courseName: "概率论",
              route: "/homework",
            },
            {
              id: "review:2026-11-28",
              kind: "review",
              title: "今日复习提醒 · 12 张到期闪卡",
              body: "记忆曲线黄金窗口：花 5 分钟巩固 12 张到期闪卡",
              triggerAtMs: Date.now() + 8 * 3600 * 1000,
              triggerAtIso: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
              courseName: "今日复习",
              route: "/review",
            },
          ]
        : [],
      generatedAt: new Date().toISOString(),
    });

    // Inject mock Android StudyReminderWidget native bridge before page load
    await page.addInitScript(() => {
      const log: Record<string, unknown[]> = {
        syncReminders: [],
        updateWidget: [],
        requestPinWidget: [],
        sendTestNotification: [],
      };
      (window as unknown as Record<string, unknown>).__REMINDER_BRIDGE_LOG__ = log;
      (window as unknown as Record<string, unknown>).__SCHOLARPULSE_REMINDER_WIDGET__ = {
        getStatus: async () => ({
          notificationsGranted: true,
          exactAlarmAllowed: true,
          scheduledCount: 3,
          widgetCount: 1,
          pinWidgetSupported: true,
        }),
        requestNotificationPermission: async () => ({ granted: true }),
        syncReminders: async (opts: { reminders: unknown[] }) => {
          log.syncReminders.push(opts.reminders);
          return {
            scheduledCount: opts.reminders.length,
            notificationsGranted: true,
            exactAlarmAllowed: true,
          };
        },
        cancelAllReminders: async () => ({ cancelled: true }),
        sendTestNotification: async (opts: unknown) => {
          log.sendTestNotification.push(opts);
          return { posted: true, notificationsGranted: true };
        },
        updateWidget: async (opts: { snapshot: unknown }) => {
          log.updateWidget.push(opts.snapshot);
          return { updated: true, widgetCount: 1 };
        },
        requestPinWidget: async () => {
          log.requestPinWidget.push(Date.now());
          return { supported: true, requested: true };
        },
      };
    });

    await page.route(/\/api\/(v1\/)?settings\/reminders(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as Partial<typeof prefs>;
        prefs = { ...prefs, ...body };
        await route.fulfill({ json: prefs });
        return;
      }
      await route.fulfill({ json: prefs });
    });

    await page.route(/\/api\/(v1\/)?reminders\/feed(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: buildFeed() });
    });

    // 1. Enter from /tools -> 提醒小组件
    await page.goto("/tools");
    await expect(page.getByTestId("tools-item-reminders")).toBeVisible();
    await page.getByTestId("tools-item-reminders").click();
    await expect(page).toHaveURL(/\/settings\/reminders/);
    await expect(page.getByTestId("reminders-settings-page")).toBeVisible();

    // Verify 390px layout health & zero native <select>
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(overflow).toBe(true);
    await expect(page.locator("select")).toHaveCount(0);

    // 2. Verify live Android 4x2 widget preview card
    const preview = page.getByTestId("widget-live-preview");
    await expect(preview).toContainText("周六 · 第14周");
    await expect(preview).toContainText("下节 · 线性代数");
    await expect(preview).toContainText("主楼 A-204");
    await expect(preview).toContainText("12");

    // 3. Verify upcoming 7-day reminder queue renders all 3 kinds
    const list = page.getByTestId("reminders-upcoming-list");
    await expect(list).toContainText("即将上课 · 线性代数");
    await expect(list).toContainText("作业截止提醒 · 概率论");
    await expect(list).toContainText("今日复习提醒 · 12 张到期闪卡");

    await page.screenshot({ path: `${ARTIFACT_DIR}/reminders-widget-390.png`, fullPage: true });

    // 4. Update class lead time to 30m, homework lead to 6h, enable quiet hours
    await page.getByTestId("class-lead-30").click();
    await expect(list).toContainText("30 分钟后上课");
    await page.getByTestId("homework-lead-6").click();
    await expect(list).toContainText("提前 6 小时");
    await page.getByTestId("reminder-quiet-toggle").click();
    await expect(page.getByTestId("reminder-quiet-toggle")).toHaveAttribute("aria-checked", "true");

    // 5. Trigger Android 1-tap pin widget + test notification
    await page.getByTestId("widget-pin-btn").click();
    await expect(page.getByTestId("reminders-toast")).toContainText("已唤起系统弹窗");

    await page.getByTestId("reminder-test-btn").click();
    await expect(page.getByTestId("reminders-toast")).toContainText("已发送一条系统测试通知");

    // 6. Verify native bridge actually received alarms, widget snapshot, pin call & test notification
    const bridgeLog = await page.evaluate(
      () =>
        (window as unknown as { __REMINDER_BRIDGE_LOG__: Record<string, unknown[]> })
          .__REMINDER_BRIDGE_LOG__,
    );
    expect(bridgeLog.syncReminders.length).toBeGreaterThanOrEqual(2);
    expect(bridgeLog.updateWidget.length).toBeGreaterThanOrEqual(2);
    expect(bridgeLog.requestPinWidget.length).toBe(1);
    expect(bridgeLog.sendTestNotification.length).toBe(1);
  });
});
