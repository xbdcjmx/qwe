import { expect, test } from "@playwright/test";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
  "base64",
);

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("智脉笔记移动端发布验收（截图导课 + 热更新弹窗）", () => {
  test("截图 AI 导课默认勾选有效课程并成功导入激活学期", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("scholarpulse-onboarding-done-v2", "1");
    });

    await page.route("**/api/v1/timetable/import/image/preview*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          warnings: [],
          rows: [
            {
              slot: {
                courseName: "高等数学（上）",
                teacher: "王教授",
                location: "教三-204",
                dayOfWeek: 1,
                startPeriod: 1,
                endPeriod: 2,
                startWeek: 1,
                endWeek: 16,
                weekType: "all",
                customWeeks: [],
              },
              confidence: 0.94,
              requiresReview: false,
              duplicate: false,
              problems: [],
              conflicts: [],
            },
            {
              slot: {
                courseName: "线性代数",
                teacher: "李老师",
                location: "教一-108",
                dayOfWeek: 3,
                startPeriod: 3,
                endPeriod: 4,
                startWeek: 1,
                endWeek: 16,
                weekType: "all",
                customWeeks: [],
              },
              confidence: null,
              requiresReview: true,
              duplicate: false,
              problems: [],
              conflicts: [],
            },
          ],
        }),
      });
    });

    let confirmPayload: unknown = null;
    await page.route("**/api/v1/timetable/import/image/confirm", async (route) => {
      confirmPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          importedCount: 2,
          skippedDuplicates: 0,
          coursesCreated: 2,
          slots: [],
          warnings: [],
        }),
      });
    });

    await page.goto("/timetable/manage", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("timetable-manage-screenshot-btn")).toBeVisible({ timeout: 15000 });

    // 上传测试截图，验证预览弹窗默认勾选 2 项（包含 requiresReview=true 条目）
    await page.getByTestId("timetable-image-file-input").setInputFiles({
      name: "schedule.png",
      mimeType: "image/png",
      buffer: TINY_PNG,
    });

    const dialog = page.getByTestId("timetable-image-preview");
    await expect(dialog).toBeVisible({ timeout: 10000 });
    const confirmBtn = page.getByTestId("timetable-image-confirm-btn");
    await expect(confirmBtn).toBeEnabled();
    await expect(confirmBtn).toContainText("确认导入（2 项）");

    await page.screenshot({ path: `${ARTIFACT_DIR}/screenshot-import-preview-390.png` });

    await confirmBtn.click();
    await expect(dialog).toBeHidden({ timeout: 10000 });
    expect((confirmPayload as { slots?: unknown[] })?.slots?.length).toBe(2);
  });

  test("截图导课显示 AI 大模型提醒，快速导课弹窗支持 Word/PDF 文字版课表导入预览", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("scholarpulse_onboarding_tour_done_v2", "1");
    });

    await page.route("**/api/v1/timetable/import/document/preview*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          warnings: ["已从文字版文档本地解析出课程，请核对节次与周次后确认导入。"],
          rows: [
            {
              slot: {
                courseName: "数值分析",
                teacher: "陈教授",
                location: "教三-204",
                dayOfWeek: 1,
                startPeriod: 1,
                endPeriod: 2,
                startWeek: 1,
                endWeek: 16,
                weekType: "all",
                customWeeks: [],
              },
              confidence: 0.92,
              requiresReview: false,
              duplicate: false,
              problems: [],
              conflicts: [],
            },
          ],
        }),
      });
    });

    await page.goto("/timetable/manage", { waitUntil: "networkidle" });
    await expect(page.getByTestId("timetable-screenshot-ai-badge")).toContainText("需接入 AI 大模型");

    // 打开「扫码 / 文件快速导课」弹窗，核验 AI 模型提醒 + Word/PDF 导入入口并截图
    await page.getByRole("button", { name: /扫码 \/ 文件快速导课/ }).click();
    await expect(page.getByTestId("quick-import-ai-reminder")).toBeVisible();
    await expect(page.getByTestId("timetable-import-word-pdf-btn")).toBeVisible();
    await page.screenshot({ path: `${ARTIFACT_DIR}/quick-import-word-pdf-390.png` });

    // 上传 Word 文档，核验打开「核对文档课表识别结果」弹窗
    await page.getByTestId("timetable-doc-file-input").setInputFiles({
      name: "schedule.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("PK\x03\x04dummy"),
    });
    const previewDialog = page.getByTestId("timetable-image-preview");
    await expect(previewDialog).toBeVisible({ timeout: 10000 });
    await expect(previewDialog).toContainText("核对文档课表识别结果");
    await expect(previewDialog).toContainText("数值分析");
  });

  test("打开软件自动检测阿里云热更新并弹出升级提示框，点击立即更新触发下载与自动重启", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("scholarpulse-onboarding-done-v2", "1");
      let progressCb: ((ev: { phase: string; progress: number; message: string }) => void) | null = null;
      (window as unknown as Record<string, unknown>).__OTA_DOWNLOAD_CALLED__ = null;
      (window as unknown as Record<string, unknown>).__SCHOLARPULSE_APP_UPDATER__ = {
        getCurrentInfo: async () => ({
          otaVersion: "",
          isUsingOtaBundle: false,
          activeBundlePath: "",
          nativeVersionCode: 1,
          nativeVersionName: "1.0",
        }),
        notifyAppReady: async () => ({ ready: true }),
        addListener: async (_name: string, cb: (ev: { phase: string; progress: number; message: string }) => void) => {
          progressCb = cb;
          return { remove: async () => {} };
        },
        downloadAndApply: async (opts: Record<string, unknown>) => {
          (window as unknown as Record<string, unknown>).__OTA_DOWNLOAD_CALLED__ = opts;
          progressCb?.({ phase: "downloading", progress: 45, message: "正在下载更新包（45%）…" });
          await new Promise((r) => setTimeout(r, 120));
          progressCb?.({ phase: "restarting", progress: 100, message: "更新完成，正在自动重启智脉笔记…" });
          await new Promise((r) => setTimeout(r, 80));
          return { applied: true, version: String(opts.version || ""), restarting: true };
        },
        resetToBuiltIn: async () => ({ reset: true }),
      };
    });

    await page.route("**/api/v1/app/update/check*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          hasUpdate: true,
          needsApkUpgrade: false,
          currentVersion: "1.0.0",
          latestVersion: "1.0.2",
          minNativeVersionCode: 1,
          releaseNotes: "- 全新透明玻璃桌面图标\n- 修复截图 AI 导课与桌面小组件倒计时\n- 支持阿里云静默热更新并自动重启",
          mandatory: false,
          bundleUrl: "/api/v1/app/update/bundle/zhimai-web-1.0.2.zip",
          apkDownloadUrl: null,
          sha256: "deadbeef",
          sizeBytes: 3450000,
          publishedAt: "2026-12-01T12:00:00Z",
        }),
      });
    });

    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("settings-check-update-btn")).toBeVisible({ timeout: 15000 });

    const modal = page.getByTestId("ota-update-modal");
    await expect(modal).toBeVisible({ timeout: 8000 });
    await expect(modal).toContainText("发现新版本 v1.0.2");
    await page.screenshot({ path: `${ARTIFACT_DIR}/ota-update-modal-light-390.png` });

    // 验证深色模式下弹窗同样清晰高对比度
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      document.documentElement.dataset.theme = "dark";
    });
    await page.screenshot({ path: `${ARTIFACT_DIR}/ota-update-modal-dark-390.png` });

    // 点击“立即更新并重启”，验证进度条渲染并调用原生 downloadAndApply
    await page.getByTestId("ota-update-confirm-btn").click();
    await expect(page.getByTestId("ota-update-progress")).toBeVisible({ timeout: 5000 });
    const called = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__OTA_DOWNLOAD_CALLED__ as { version?: string; sha256?: string } | null,
    );
    expect(called?.version).toBe("1.0.2");
    expect(called?.sha256).toBe("deadbeef");
  });
});
