import { expect, test } from "@playwright/test";

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAW0lEQVR42u3PMQEAAAwCoPVP7W0O4gE4W5IkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZKkfQ0lAAGj5kT5AAAAAElFTkSuQmCC";

test.describe("7-Item Audit Fixes Verification", () => {
  test("Proof Tree renders real extracted assumptions & rigor score in session workspace", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/\/api\/(v1\/)?sessions\/sess-pt-1\/detail(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          session: {
            id: "sess-pt-1",
            courseId: "c-math",
            courseName: "实分析",
            title: "压缩映射不动点定理",
            sessionMode: "lecture",
            startedAt: "2026-11-27T08:00:00Z",
            audioCount: 1,
            snapshotCount: 0,
            noteBlockCount: 2,
            needsReviewCount: 0,
            durationMs: 60000,
          },
          audioSegments: [],
          snapshots: [],
          noteBlocks: [
            {
              id: "nb-pt-1",
              sessionId: "sess-pt-1",
              title: "完备度量空间定义",
              blockType: "formula",
              contentMd: "假设 $(X, d)$ 完备且满足压缩条件 $d(Tx, Ty) \\le q d(x, y)$。",
              confidenceScore: 0.92,
              needsReview: false,
              userVerified: true,
              orderIndex: 0,
              evidence: [],
              createdAt: "2026-11-27T08:02:00Z",
            },
          ],
          doubtMarkers: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-pt-1\/events(?:\?.*)?$/, (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-pt-1\/proof-tree(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessionId: "sess-pt-1",
          sessionTitle: "压缩映射不动点定理",
          courseName: "实分析",
          totalTheorems: 2,
          rigorScore: 0.895,
          steps: [
            {
              stepId: "step-1",
              noteId: "nb-pt-1",
              stepOrder: 1,
              title: "完备度量空间定义",
              theoremType: "axiom",
              latexFormula: "d(Tx, Ty) \\le q d(x, y)",
              plainMath: "d(Tx, Ty) <= q d(x, y)",
              explanation: "在完备度量空间中定义压缩映射。",
              timestampStartMs: 12000,
              timestampEndMs: 28000,
              groundingConfidence: 0.92,
              verified: true,
              assumptions: ["假设 (X, d) 是完备度量空间", "满足 0 < q < 1"],
            },
            {
              stepId: "step-2",
              noteId: "nb-pt-2",
              stepOrder: 2,
              title: "柯西列极限唯一性",
              theoremType: "derivation",
              latexFormula: "x^* = T(x^*)",
              plainMath: "x* = T(x*)",
              explanation: "迭代序列收敛至唯一不动点。",
              timestampStartMs: 30000,
              timestampEndMs: 52000,
              groundingConfidence: 0.88,
              verified: true,
              assumptions: [],
            },
          ],
        },
      }),
    );

    await page.goto("/session?id=sess-pt-1");
    await expect(page.getByTestId("session-proof-tree-toggle")).toBeVisible();
    await page.getByTestId("session-proof-tree-toggle").click();

    const panel = page.getByTestId("proof-tree-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("proof-tree-rigor")).toContainText("90%");
    await expect(panel).toContainText("假设 (X, d) 是完备度量空间");
    await expect(panel).toContainText("柯西列极限唯一性");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("Settings privacy autonomy card + Timetable portal zero-credential notice work cleanly", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let autoClean = false;
    let audioFiles = 2;

    await page.route(/\/api\/(v1\/)?settings\/privacy(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as { autoCleanAudioAfterCompile?: boolean };
        autoClean = Boolean(body.autoCleanAudioAfterCompile);
      }
      await route.fulfill({
        json: {
          autoCleanAudioAfterCompile: autoClean,
          audioFilesCount: audioFiles,
          audioBytesTotal: audioFiles * 204800,
          cleanableAudioFiles: audioFiles,
          cleanableAudioBytes: audioFiles * 204800,
        },
      });
    });
    await page.route(/\/api\/(v1\/)?settings\/privacy\/clean-audio(?:\?.*)?$/, async (route) => {
      const cleaned = audioFiles;
      audioFiles = 0;
      await route.fulfill({
        json: {
          autoCleanAudioAfterCompile: autoClean,
          audioFilesCount: 0,
          audioBytesTotal: 0,
          cleanableAudioFiles: 0,
          cleanableAudioBytes: 0,
          cleanedFiles: cleaned,
          bytesFreed: cleaned * 204800,
          sessionsCleaned: 1,
        },
      });
    });

    await page.goto("/settings");
    // 隐私与数据管理、学期归档库及提醒小组件均已收入上方设置栏，且「外观」与其余栏高度一致
    const menuRows = page.getByTestId("settings-main-menu").locator("> *");
    await expect(menuRows).toHaveCount(7);
    const heights = await menuRows.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(4);

    await page.getByTestId("settings-privacy-btn").click();
    const privacyCard = page.getByTestId("settings-privacy-card");
    await expect(privacyCard).toBeVisible();
    await expect(page.getByTestId("privacy-export-all-btn")).toBeVisible();

    const toggle = page.getByTestId("privacy-auto-clean-toggle");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    await page.getByTestId("privacy-clean-audio-btn").click();
    await expect(page.getByRole("status")).toContainText("已清理 2 个已编译音频文件");

    // Check timetable import-browser local zero-credential storage notice
    await page.goto("/timetable/import-browser");
    await expect(page.getByTestId("portal-privacy-notice")).toBeVisible();
    await expect(page.getByTestId("portal-privacy-notice")).toContainText("本地零存密承诺");
  });

  test("Meetings page reuses Android BackgroundRecorder foreground keep-alive service", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let uploadedChunks = 0;
    await page.route(/\/api\/(v1\/)?sessions(?:\?sessionMode=meeting)?$/, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 201,
          json: {
            id: "mt-bg-1",
            courseId: "c-meet",
            courseName: "小组会议",
            title: "研讨 · 后台保活验证",
            sessionMode: "meeting",
            startedAt: "2026-11-27T10:00:00Z",
            audioCount: 0,
            snapshotCount: 0,
            noteBlockCount: 0,
            needsReviewCount: 0,
            durationMs: 0,
          },
        });
        return;
      }
      await route.fulfill({ json: [] });
    });
    await page.route(/\/api\/(v1\/)?meetings\/mt-bg-1\/minutes(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessionId: "mt-bg-1",
          title: "研讨 · 后台保活验证",
          minutesMd: "",
          transcript: uploadedChunks > 0 ? "组员确认后台保活录音正常。" : "",
          audioSegments: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/mt-bg-1\/audio-chunk(?:\?.*)?$/, async (route) => {
      uploadedChunks += 1;
      await route.fulfill({
        status: 201,
        json: {
          segment: {
            id: `seg-${uploadedChunks}`,
            transcript: "组员确认后台保活录音正常。",
            startMs: 0,
            endMs: 12000,
          },
        },
      });
    });

    await page.addInitScript(() => {
      const listeners: Record<string, Array<(payload: unknown) => void>> = {};
      const wavBytes = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);
      const plugin = {
        async start(opts: { sessionId: string }) {
          setTimeout(() => {
            (listeners.recordingTick || []).forEach((fn) =>
              fn({ elapsedMs: 5000, amplitude: 0.35, sessionId: opts.sessionId }),
            );
          }, 50);
          return { started: true, notificationsGranted: true };
        },
        async stop() {
          const seg = {
            sessionId: "mt-bg-1",
            fileName: "meeting-bg.wav",
            mimeType: "audio/wav",
            startMs: 0,
            endMs: 12000,
            blob: new Blob([wavBytes], { type: "audio/wav" }),
          };
          setTimeout(() => {
            (listeners.recordingStopped || []).forEach((fn) =>
              fn({ sessionId: "mt-bg-1", segments: [seg], doubts: [] }),
            );
          }, 40);
          return { stopping: true };
        },
        async getStatus() {
          return { active: false };
        },
        async drainPending() {
          return { segments: [], doubts: [] };
        },
        async deleteSegmentFile() {
          return { deleted: true };
        },
        async addListener(event: string, fn: (payload: unknown) => void) {
          listeners[event] = listeners[event] || [];
          listeners[event].push(fn);
          return {
            async remove() {
              listeners[event] = (listeners[event] || []).filter((x) => x !== fn);
            },
          };
        },
      };
      (window as unknown as Record<string, unknown>).__SCHOLARPULSE_NATIVE_RECORDER__ = plugin;
    });

    await page.goto("/meetings");
    await page.getByTestId("meeting-record-toggle").click();
    await expect(page.getByTestId("meeting-native-bg-badge")).toBeVisible();
    await expect(page.getByTestId("meeting-native-bg-badge")).toContainText("后台保活");

    await page.getByTestId("meeting-record-toggle").click();
    await expect.poll(() => uploadedChunks).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId("meeting-native-bg-badge")).toHaveCount(0);
  });

  test("Home -> 拍板书 (/agent?scene=photo) runs BoardEditorModal rectification before uploading", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let uploadedRectified = false;

    await page.route(/\/api\/(v1\/)?settings\/models(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          deepseekConfigured: true,
          deepseekFastModel: "deepseek-v4.1-flash",
          deepseekReasoningModel: "deepseek-v4-pro",
          dashscopeConfigured: false,
          qwenVlModel: "qwen-vl-max",
          disabledModels: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?providers\/overview(?:\?.*)?$/, (route) =>
      route.fulfill({ json: { providers: [] } }),
    );
    await page.route(/\/api\/(v1\/)?agent\/memories(?:\?.*)?$/, (route) =>
      route.fulfill({ json: { memories: [], libraryCounts: {} } }),
    );
    await page.route(/\/api\/(v1\/)?agent\/attachments(?:\?.*)?$/, async (route) => {
      const body = route.request().postData() || "";
      if (body.includes("-rectified")) uploadedRectified = true;
      await route.fulfill({
        status: 201,
        json: {
          attachmentId: "att-rect-1",
          fileName: "board-rectified.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 3200,
          mediaKind: "image",
          extractedText: "",
        },
      });
    });

    await page.goto("/agent?scene=photo&from=home");
    await expect(page.getByTestId("agent-photo-solve-card")).toContainText("四角透视拉平");

    await page.getByTestId("agent-photo-input").setInputFiles({
      name: "board.png",
      mimeType: "image/png",
      buffer: Buffer.from(SAMPLE_PNG_BASE64, "base64"),
    });

    await expect(page.getByTestId("board-editor-modal")).toBeVisible();
    await page.getByTestId("board-apply-btn").click();

    await expect(page.getByTestId("board-editor-modal")).toHaveCount(0);
    await expect.poll(() => uploadedRectified).toBe(true);
    await expect(page.locator("textarea")).toHaveValue(/透视矫正与去反光增强/);
  });

  test("Static Capacitor-safe query route /share/meeting?token=... renders guest meeting share", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/\/api\/(v1\/)?share\/meetings\/tok-static-1(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          shareToken: "tok-static-1",
          sessionId: "mt-share-1",
          title: "静态路由小组纪要",
          courseName: "小组会议",
          minutesMd: "## 核心决议\n- 完成 Android 静态打包验证",
          allowActionToggle: true,
          allowComments: true,
          actionItems: [
            {
              id: "act-1",
              sessionId: "mt-share-1",
              content: "检查 Capacitor 导出目录",
              assignee: "张三",
              dueLabel: "今晚",
              done: false,
              checkedBy: "",
              orderIndex: 0,
            },
          ],
          comments: [],
        },
      }),
    );

    await page.goto("/share/meeting?token=tok-static-1");
    await expect(page.getByTestId("guest-minutes-body")).toContainText("完成 Android 静态打包验证");
    await expect(page.getByTestId("guest-action-toggle-act-1")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("Agent header/no-switch-toast/verbosity+tutor payload, Timetable bottom meta zone, and Home course expand", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // 1) /agent: 标题「智脉 AI 助教」、切换偏好无弹窗、发送时真实携带 verbosity 与 tutor_mode
    let capturedChatPayload: Record<string, unknown> | null = null;
    await page.route(/\/api\/(v1\/)?settings\/models(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          deepseekConfigured: true,
          deepseekFastModel: "deepseek-v4.1-flash",
          deepseekReasoningModel: "deepseek-v4-pro",
          dashscopeConfigured: false,
          qwenVlModel: "qwen-vl-max",
          disabledModels: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?providers\/overview(?:\?.*)?$/, (route) =>
      route.fulfill({ json: { providers: [] } }),
    );
    await page.route(/\/api\/(v1\/)?agent\/memories(?:\?.*)?$/, (route) =>
      route.fulfill({ json: { memories: [], libraryCounts: {} } }),
    );
    await page.route(/\/api\/(v1\/)?agent\/chat\/stream(?:\?.*)?$/, async (route) => {
      capturedChatPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: 'data: {"type":"token","delta":"先思考第一步切入点。"}\n\ndata: {"type":"done"}\n\n',
      });
    });

    await page.goto("/agent");
    await expect(page.getByRole("heading", { name: "智脉 AI 助教" })).toBeVisible();

    // 切换回答详略 -> 精简要点（不弹出顶部 toast）
    await page.getByTestId("agent-settings-trigger").click();
    await page.getByTestId("agent-verbosity-row").click();
    await page.getByRole("button", { name: /精简要点/ }).click();
    await expect(page.getByTestId("agent-toast")).toHaveCount(0);

    // 切换辅导方式 -> 苏格拉底点拨（不弹出顶部 toast）
    await page.getByTestId("agent-settings-trigger").click();
    await page.getByTestId("agent-tutor-row").click();
    await page.getByRole("button", { name: /苏格拉底点拨/ }).click();
    await expect(page.getByTestId("agent-toast")).toHaveCount(0);

    // 发送一条消息，断言后端真实收到 verbosity="concise" & tutor_mode="socratic"
    await page.locator("textarea").fill("如何理解特征值分解？");
    await page.locator("textarea").press("Enter");
    await expect.poll(() => capturedChatPayload).not.toBeNull();
    const sent = capturedChatPayload as Record<string, unknown> | null;
    expect(sent?.verbosity).toBe("concise");
    expect(sent?.tutor_mode).toBe("socratic");

    // 2) /timetable: 教室和教师信息位于卡片下方独立区域，课程名不再拼接 @
    await page.route(/\/api\/(v1\/)?semesters(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "sem-1",
            name: "2026-2027 秋",
            startDate: "2026-09-07",
            totalWeeks: 20,
            isCurrent: true,
            isStartDateConfirmed: true,
            sectionTimes: [],
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?semesters\/sem-1\/courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          semesterId: "sem-1",
          courses: [
            {
              id: "slot-1",
              courseId: "c-1",
              courseHash: "h-1",
              name: "高等数学A1",
              courseName: "高等数学A1",
              teacher: "王建国",
              location: "A-110",
              dayOfWeek: 1,
              startSection: 3,
              endSection: 4,
              startPeriod: 3,
              endPeriod: 4,
              startWeek: 1,
              endWeek: 20,
              weekType: "all",
              weeks: Array.from({ length: 20 }, (_, i) => i + 1),
              color: "#FFE0EB",
              source: "manual",
            },
          ],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?timetable\/week(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          week: 12,
          totalWeeks: 20,
          semesterName: "2026-2027 秋",
          firstWeekMonday: "2026-09-07",
          showWeekend: true,
          periods: [],
          slots: [
            {
              id: "slot-1",
              courseId: "c-1",
              courseName: "高等数学A1",
              teacher: "王建国",
              location: "A-110",
              dayOfWeek: 1,
              startPeriod: 3,
              endPeriod: 4,
              startWeek: 1,
              endWeek: 20,
              weekType: "all",
              weeks: Array.from({ length: 20 }, (_, i) => i + 1),
              color: "#FFE0EB",
              source: "manual",
            },
          ],
        },
      }),
    );

    await page.goto("/timetable");
    const label = page.getByTestId("timetable-course-label").first();
    await expect(label).toHaveText("高等数学A1");
    const meta = page.getByTestId("timetable-course-meta").first();
    await expect(meta).toBeVisible();
    await expect(meta).toContainText("A-110");
    await expect(meta).toContainText("王建国");
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/timetable-cards-390.png",
    });

    // 3) /settings 截图校验顶部卡片各行高度整齐
    await page.goto("/settings");
    await expect(page.getByTestId("settings-privacy-btn")).toBeVisible();
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/settings-aligned-390.png",
    });

    // 4) 首页最近记录课程较多时支持一键「展开全部」查看右侧课程
    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          { id: "c1", name: "测试" },
          { id: "c2", name: "大学生健康教育" },
          { id: "c3", name: "影视鉴赏" },
          { id: "c4", name: "体育1" },
          { id: "c5", name: "高等数学A1" },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
    await page.goto("/");
    await expect(page.getByTestId("home-courses-expand-toggle")).toBeVisible();
    await page.getByTestId("home-courses-expand-toggle").click();
    await expect(page.getByRole("button", { name: "高等数学A1" })).toBeVisible();
  });
});
