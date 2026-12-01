import { expect, test } from "@playwright/test";

test("timetable restores AppShell navigation, keeps top clean without bulky banner, and renders 5-item menu", async ({
  page,
}) => {
  await page.route("**/api/**/semesters", (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route("**/api/**/timetable/week*", (route) =>
    route.fulfill({
      status: 200,
      json: {
        semesterName: "",
        firstWeekMonday: "",
        totalWeeks: 20,
        currentWeek: 1,
        selectedWeek: 1,
        showWeekend: true,
        periods: [],
        slots: [],
      },
    }),
  );

  await page.goto("/timetable");
  // Restored AppShell bottom navigation (mobile) / sidebar (desktop)
  await expect(page.getByRole("link", { name: "首页", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "课表", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "AI 助教", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "我的", exact: true })).toBeVisible();

  // Grid header appears immediately near the top (no giant onboarding card pushing grid down!)
  const dateHeaderBox = await page.getByTestId("timetable-date-header").boundingBox();
  expect(dateHeaderBox).not.toBeNull();
  expect(dateHeaderBox!.y).toBeLessThan(140);

  // Default afternoon start time is 13:00, and schedule time modal can be opened directly
  await expect(page.getByText("13:00")).toBeVisible();
  await page.getByTestId("timetable-bell-button").click();
  const bellDialog = page.getByRole("dialog", { name: "自定义节次时间表" });
  await expect(bellDialog).toBeVisible();
  await expect(bellDialog.getByRole("button", { name: "13:00 (默认)" })).toBeVisible();
  await bellDialog.getByRole("button", { name: "13:30 开始" }).click();
  await expect(bellDialog.locator('input[type="time"]').nth(8)).toHaveValue("13:30");
  await bellDialog.getByRole("button", { name: "取消" }).click();

  await page.getByTestId("timetable-plus-button").click();
  await page.waitForURL(/\/timetable\/manage/);
  await expect(page.getByTestId("timetable-manage-page")).toBeVisible();
  await expect(page.getByRole("button", { name: /切换.*学期/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /教务系统导课/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /手动添课/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /蹭课/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /扫码.*导课/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /节次作息与学期总周数/ })).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test("nationwide school selector -> sanitized WebView parse -> import -> start-date wheel flow", async ({
  page,
}) => {
  const semesters: Array<Record<string, unknown>> = [];
  let importedCourses: Array<Record<string, unknown>> = [];

  await page.route("**/api/**/schools*", (route) =>
    route.fulfill({
      status: 200,
      json: [
        { id: "sylu", name: "沈阳理工大学", pinyin: "沈理工", province: "辽宁", isActive: true },
        { id: "tsinghua", name: "清华大学", pinyin: "清华", province: "北京", isActive: true },
      ],
    }),
  );

  await page.route("**/api/**/schools/*/systems", (route) =>
    route.fulfill({
      status: 200,
      json: [
        {
          id: "sylu-ug",
          schoolId: "sylu",
          name: "教务系统",
          audienceTag: "本科/专科",
          iconType: "undergrad",
          loginUrl: "https://jxw.sylu.edu.cn/xtgl/login_slogin.html",
          timetableUrlHint: null,
          systemType: "zf_new",
          userAgentMode: "desktop",
          adapterId: null,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: "sylu-pg",
          schoolId: "sylu",
          name: "研究生教务",
          audienceTag: "研究生",
          iconType: "grad",
          loginUrl: "https://yjs.sylu.edu.cn/",
          timetableUrlHint: null,
          systemType: "generic",
          userAgentMode: "desktop",
          adapterId: null,
          sortOrder: 2,
          isActive: true,
        },
      ],
    }),
  );

  await page.route("**/api/**/semesters", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { name: string; totalWeeks?: number };
      const sem = {
        id: "sem-synth-1",
        userId: "default",
        name: body.name,
        startDate: null,
        isStartDateConfirmed: false,
        totalWeeks: body.totalWeeks || 20,
        sectionTimes: [
          { period: 1, startTime: "08:00", endTime: "08:45" },
          { period: 2, startTime: "08:55", endTime: "09:40" },
          { period: 3, startTime: "10:00", endTime: "10:45" },
          { period: 4, startTime: "10:55", endTime: "11:40" },
        ],
        isCurrent: true,
      };
      semesters.splice(0, semesters.length, sem);
      await route.fulfill({ status: 201, json: sem });
      return;
    }
    await route.fulfill({ status: 200, json: semesters });
  });

  await page.route("**/api/**/semesters/sem-synth-1", async (route) => {
    await route.fulfill({ status: 200, json: semesters[0] });
  });

  await page.route("**/api/**/semesters/sem-synth-1/config", async (route) => {
    const patch = route.request().postDataJSON() as {
      startDate?: string;
      isStartDateConfirmed?: boolean;
    };
    semesters[0] = {
      ...semesters[0],
      startDate: patch.startDate ?? semesters[0].startDate,
      isStartDateConfirmed: patch.isStartDateConfirmed ?? true,
    };
    await route.fulfill({ status: 200, json: semesters[0] });
  });

  await page.route("**/api/**/semesters/sem-synth-1/courses", async (route) => {
    await route.fulfill({
      status: 200,
      json: { semester: semesters[0], courses: importedCourses },
    });
  });

  let capturedParseBody = "";
  await page.route("**/api/**/import/parse", async (route) => {
    capturedParseBody = route.request().postData() || "";
    await route.fulfill({
      status: 200,
      json: {
        status: "ok",
        parseStage: "tier2_table",
        warnings: [],
        courses: [
          {
            courseHash: "hash-alpha-1",
            name: "Synthetic Linear Systems",
            teacher: "Prof. Test",
            location: "Hall-101",
            dayOfWeek: 1,
            startSection: 1,
            endSection: 3,
            weeks: [1, 2, 3, 4, 5, 6],
            rawWeekText: "1-6周",
            source: "jw_import",
          },
        ],
      },
    });
  });

  await page.route("**/api/**/semesters/sem-synth-1/courses/import", async (route) => {
    const body = route.request().postDataJSON() as { courses: Array<Record<string, unknown>> };
    importedCourses = body.courses;
    await route.fulfill({
      status: 200,
      json: {
        semesterId: "sem-synth-1",
        importedCount: body.courses.length,
        replacedCount: 0,
        skippedDuplicates: 0,
        coursesCreated: body.courses.length,
        isStartDateConfirmed: false,
        courses: body.courses,
        warnings: [],
      },
    });
  });

  // 1. Go to /timetable/systems -> nationwide presets (沈阳理工大学 + 换校/定位)
  await page.goto("/timetable/systems");
  await expect(page.getByRole("heading", { name: "沈阳理工大学" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /本科\/专科/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /研究生/ })).toBeVisible();

  // Open nationwide school picker & locate button
  await page.getByTestId("switch-university-btn").click();
  const schoolDialog = page.getByRole("dialog", { name: "选择全国高校与定位大学" });
  await expect(schoolDialog.getByRole("button", { name: /定位大学/ })).toBeVisible();
  await expect(schoolDialog.getByText("清华大学")).toBeVisible();
  await schoolDialog.getByText("沈阳理工大学").click();

  await page.getByRole("button", { name: "进入", exact: true }).click();

  // 2. Now in WebViewImportPage
  await page.waitForURL(/\/timetable\/import-browser/);
  await page.getByTestId("toggle-capture-panel-btn").click();
  await page.getByTestId("ua-toggle-btn").click();
  await expect(page.getByTestId("ua-toggle-btn")).toContainText("手机UA");
  await page.getByRole("button", { name: /源码\/XHR采集/ }).click();

  await page
    .getByTestId("collector-html-input")
    .fill(
      '<input type="password" value="TOP_SECRET_PWD"><table><tr><th>周一</th></tr><tr><td>Synthetic Linear Systems<br/>1-6周<br/>Prof. Test<br/>Hall-101</td></tr></table>',
    );
  await page.getByTestId("recognize-import-btn").click();

  expect(capturedParseBody).not.toContain("TOP_SECRET_PWD");
  expect(capturedParseBody).not.toContain('type="password"');

  await expect(page.getByText("识别到 1 节课程")).toBeVisible();
  await page.getByTestId("confirm-import-courses-btn").click();

  // 3. Returned to /timetable -> ImportResultModal & compact dark SetupBanner
  await page.waitForURL(/\/timetable\?semesterId=sem-synth-1/);
  await expect(page.getByText("课表已更新")).toBeVisible();
  await page.getByRole("button", { name: "查看课表" }).click();

  await expect(page.getByText(/Synthetic Linear Systems/)).toBeVisible();
  await expect(page.getByTestId("timetable-setup-banner")).toBeVisible();
  await page.getByRole("link", { name: "立即设置" }).click();

  // 4. SemesterStartDatePage -> select confirmed Monday -> save
  await page.waitForURL(/\/timetable\/start-date/);
  await expect(page.getByText("开学日期需要填写你开学的第一天")).toBeVisible();
  await page.getByRole("button", { name: "设为本周一" }).click();
  await expect(page.getByTestId("start-date-live-status")).toHaveText("第 1 周");
  await page.getByRole("button", { name: "确认" }).click();

  await page.waitForURL(/\/timetable\?semesterId=sem-synth-1$/);
  await expect(page.getByTestId("timetable-week-trigger")).toContainText("第 1 周");
});

test("mobile 390x844 renders multi-section span, conflict badge, non-current pill, and escapes XSS", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });

  await page.route("**/api/**/semesters", (route) =>
    route.fulfill({
      status: 200,
      json: [
        {
          id: "sem-edge-1",
          userId: "default",
          name: "2026-2027 第1学期",
          startDate: new Date().toISOString().slice(0, 10),
          isStartDateConfirmed: true,
          totalWeeks: 20,
          sectionTimes: [
            { period: 1, startTime: "08:00", endTime: "08:45" },
            { period: 2, startTime: "08:55", endTime: "09:40" },
            { period: 3, startTime: "10:00", endTime: "10:45" },
            { period: 4, startTime: "10:55", endTime: "11:40" },
          ],
          isCurrent: true,
        },
      ],
    }),
  );

  await page.route("**/api/**/semesters/sem-edge-1/courses", (route) =>
    route.fulfill({
      status: 200,
      json: {
        semester: {
          id: "sem-edge-1",
          userId: "default",
          name: "2026-2027 第1学期",
          startDate: new Date().toISOString().slice(0, 10),
          isStartDateConfirmed: true,
          totalWeeks: 20,
          sectionTimes: [
            { period: 1, startTime: "08:00", endTime: "08:45" },
            { period: 2, startTime: "08:55", endTime: "09:40" },
            { period: 3, startTime: "10:00", endTime: "10:45" },
            { period: 4, startTime: "10:55", endTime: "11:40" },
          ],
          isCurrent: true,
        },
        courses: [
          {
            id: "c-span-4",
            courseHash: "h1",
            name: "<img src=x onerror=\"window.__xssTriggered=1\">Lab Block",
            teacher: "Prof. Safe",
            location: "Lab-1",
            dayOfWeek: 1,
            startSection: 1,
            endSection: 4,
            weeks: [1, 2, 3],
            rawWeekText: "1-3周",
            source: "jw_import",
          },
          {
            id: "c-conflict-2",
            courseHash: "h2",
            name: "Audit Conflict Course",
            teacher: "Prof. Two",
            location: "Room-2",
            dayOfWeek: 1,
            startSection: 2,
            endSection: 3,
            weeks: [1, 2],
            rawWeekText: "1-2周",
            source: "audit",
          },
          {
            id: "c-non-curr",
            courseHash: "h3",
            name: "Future Week Course",
            teacher: "Prof. Future",
            location: "Room-9",
            dayOfWeek: 7,
            startSection: 1,
            endSection: 2,
            weeks: [15, 16],
            rawWeekText: "15-16周",
            source: "manual",
          },
        ],
      },
    }),
  );

  await page.goto("/timetable");
  // Mobile bottom nav present
  await expect(page.getByTestId("mobile-nav")).toBeVisible();
  await expect(page.getByText("非本周", { exact: true })).toBeVisible();

  const xssFlag = await page.evaluate(
    () => (window as unknown as { __xssTriggered?: number }).__xssTriggered,
  );
  expect(xssFlag).toBeUndefined();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );
  expect(overflow).toBe(false);

  // Open overlapping cluster card & confirm both courses appear in sheet
  await page.getByRole("button", { name: /Audit Conflict Course/ }).click();
  await expect(page.getByText("该时段共有 2 门排课")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Lab Block/ })).toBeVisible();
});
