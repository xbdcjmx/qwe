import { expect, test } from "@playwright/test";

const ARTIFACT_SHARE_MODAL_SHOT =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/share-import-modal-390.png";

test.describe("Android native background recording & system share import", () => {
  test("system share modal imports PPT to courseware, image to classroom, and text to AI agent on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const coursewareUploads: Array<{ folder: string; title: string; fileName: string }> = [];
    const snapshotUploads: Array<{ sessionId: string; sourceType: string }> = [];

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [{ id: "course-la", name: "线性代数", code: "MATH201", teacher: "陈教授" }],
      }),
    );

    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "sess-live-1",
            courseId: "course-la",
            courseName: "线性代数",
            title: "第3章 矩阵特征值",
            sessionMode: "lecture",
            startedAt: "2026-11-27T08:00:00Z",
            audioCount: 0,
            snapshotCount: 0,
            noteCount: 0,
            reviewCount: 0,
            durationMs: 0,
          },
        ],
      }),
    );

    await page.route(/\/api\/(v1\/)?courseware(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postData() || "";
        coursewareUploads.push({
          folder: body.includes("微信课件分享") ? "微信课件分享" : "",
          title: body.includes("线性代数第3章") ? "线性代数第3章" : "",
          fileName: body.includes("线性代数第3章.pptx") ? "线性代数第3章.pptx" : "",
        });
        await route.fulfill({
          status: 201,
          json: {
            id: "cw-shared-1",
            title: "线性代数第3章",
            courseId: "course-la",
            courseName: "线性代数",
            folderName: "微信课件分享",
            fileName: "线性代数第3章.pptx",
            fileSize: 2048,
            pageCount: 12,
            keyPoints: [],
            slides: [],
            createdAt: "2026-11-27T12:00:00Z",
          },
        });
        return;
      }
      await route.fulfill({ json: [] });
    });

    await page.route(/\/api\/(v1\/)?sessions\/sess-live-1\/snapshot(?:\?.*)?$/, async (route) => {
      const body = route.request().postData() || "";
      snapshotUploads.push({
        sessionId: "sess-live-1",
        sourceType: body.includes("board") ? "board" : "",
      });
      await route.fulfill({
        status: 200,
        json: {
          snapshot: {
            id: "snap-1",
            sessionId: "sess-live-1",
            capturedAtMs: 0,
            imageUrl: "/media/snap-1.png",
            sourceType: "board",
            parsedMarkdown: "特征值分解 $A v = \\lambda v$",
            latexBlocks: ["A v = \\lambda v"],
            confidence: 0.96,
          },
          model: "qwen-vl",
          latencyMs: 120,
        },
      });
    });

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

    await page.goto("/");
    await expect(page.getByText("第3章 矩阵特征值")).toBeVisible();

    // 1) 模拟从微信分享 PPTX -> 自动弹出系统分享导入框并默认选中「课件仓库」
    await page.evaluate(() => {
      const fakePptBlob = new Blob(["PK\x03\x04dummy-pptx-bytes"], {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      });
      window.dispatchEvent(
        new CustomEvent("scholarpulse:incoming-share", {
          detail: {
            batchId: "batch-ppt-1",
            receivedAtMs: Date.now(),
            items: [
              {
                id: "item-ppt-1",
                fileName: "线性代数第3章.pptx",
                mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                sizeBytes: 245760,
                kind: "ppt",
                blob: fakePptBlob,
              },
            ],
          },
        }),
      );
    });

    const modal = page.getByTestId("share-import-modal");
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("线性代数第3章.pptx");

    // 移动端 390px 零横向溢出检查 + 截图视觉检查
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: ARTIFACT_SHARE_MODAL_SHOT });

    await page.getByTestId("share-courseware-folder").fill("微信课件分享");
    await page.getByTestId("share-import-submit").click();
    await expect(page.getByTestId("share-import-success")).toContainText("微信课件分享");
    expect(coursewareUploads).toHaveLength(1);
    expect(coursewareUploads[0]).toEqual({
      folder: "微信课件分享",
      title: "线性代数第3章",
      fileName: "线性代数第3章.pptx",
    });

    await page.getByTestId("share-import-close").click();
    await expect(modal).toBeHidden();

    // 2) 模拟从 QQ / 相册分享板书图片 -> 自动选中「当前课堂」并上传到板书解析接口
    await page.evaluate(() => {
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      const imgBlob = new Blob([pngBytes], { type: "image/png" });
      window.dispatchEvent(
        new CustomEvent("scholarpulse:incoming-share", {
          detail: {
            batchId: "batch-img-2",
            receivedAtMs: Date.now(),
            items: [
              {
                id: "item-img-1",
                fileName: "板书推导.png",
                mimeType: "image/png",
                sizeBytes: 102400,
                kind: "image",
                blob: imgBlob,
              },
            ],
          },
        }),
      );
    });

    await expect(modal).toBeVisible();
    await expect(page.getByTestId("share-import-submit")).toContainText("导入当前课堂");
    await page.getByTestId("share-import-submit").click();
    await expect(page.getByTestId("share-import-success")).toContainText("导入所选课堂");
    expect(snapshotUploads).toHaveLength(1);
    expect(snapshotUploads[0]).toEqual({ sessionId: "sess-live-1", sourceType: "board" });

    await page.getByTestId("share-import-close").click();
    await expect(modal).toBeHidden();

    // 3) 模拟从浏览器分享文本 -> 自动选中「AI 助教」并跳转带入输入框
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("scholarpulse:incoming-share", {
          detail: {
            batchId: "batch-txt-3",
            receivedAtMs: Date.now(),
            items: [
              {
                id: "item-txt-1",
                fileName: "浏览器摘录",
                mimeType: "text/plain",
                sizeBytes: 64,
                kind: "text",
                text: "请用几何直觉解释奇异值分解 SVD 与特征值分解的区别",
              },
            ],
          },
        }),
      );
    });

    await expect(modal).toBeVisible();
    await expect(page.getByTestId("share-import-submit")).toContainText("发给 AI 助教");
    await page.getByTestId("share-import-submit").click();
    await expect(page).toHaveURL(/\/agent/);
    await expect(page.locator("textarea")).toHaveValue(/奇异值分解 SVD/);
  });

  test("native Android foreground recorder stays alive in background and syncs notification doubts + WAV segments", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const createdDoubts: Array<{ id: string; sessionId: string; atMs: number; label: string; note: string; resolved: boolean; createdAt: string }> = [];
    let audioChunkUploads = 0;

    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "sess-rec-1",
            courseId: "course-calc",
            courseName: "高等数学",
            title: "拉格朗日中值定理",
            sessionMode: "lecture",
            startedAt: "2026-11-27T09:00:00Z",
            audioCount: 0,
            snapshotCount: 0,
            noteCount: 0,
            reviewCount: 0,
            durationMs: 0,
          },
        ],
      }),
    );

    await page.route(/\/api\/(v1\/)?sessions\/sess-rec-1(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "PATCH") {
        await route.fulfill({ status: 200, json: { id: "sess-rec-1", endedAt: new Date().toISOString() } });
        return;
      }
      await route.fulfill({
        json: {
          id: "sess-rec-1",
          courseId: "course-calc",
          courseName: "高等数学",
          title: "拉格朗日中值定理",
          sessionMode: "lecture",
          startedAt: "2026-11-27T09:00:00Z",
          audioEndMs: 0,
          durationMs: 0,
        },
      });
    });

    await page.route(/\/api\/(v1\/)?sessions\/sess-rec-1\/detail(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          session: { id: "sess-rec-1", courseName: "高等数学", title: "拉格朗日中值定理" },
          audioSegments: [],
          snapshots: [],
          notes: [],
        },
      }),
    );

    await page.route(/\/api\/(v1\/)?sessions\/sess-rec-1\/doubt-markers(?:\?.*)?$/, (route) =>
      route.fulfill({ json: createdDoubts }),
    );

    await page.route(/\/api\/(v1\/)?sessions\/sess-rec-1\/doubt-marker(?:\?.*)?$/, async (route) => {
      const payload = route.request().postDataJSON() as { atMs?: number; label?: string; note?: string };
      const item = {
        id: `doubt-${createdDoubts.length + 1}`,
        sessionId: "sess-rec-1",
        atMs: payload.atMs ?? 0,
        label: payload.label ?? "课堂疑问",
        note: payload.note ?? "",
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      createdDoubts.push(item);
      await route.fulfill({ status: 201, json: item });
    });

    await page.route(/\/api\/(v1\/)?sessions\/sess-rec-1\/audio-chunk(?:\?.*)?$/, async (route) => {
      audioChunkUploads += 1;
      await route.fulfill({
        status: 201,
        json: {
          id: `seg-${audioChunkUploads}`,
          sessionId: "sess-rec-1",
          startMs: 0,
          endMs: 14000,
          transcript: "今天我们讲拉格朗日中值定理的证明思路",
        },
      });
    });

    // 注入原生 BackgroundRecorder 插件模拟桥
    await page.addInitScript(() => {
      const listeners: Record<string, Array<(data: any) => void>> = {};
      let active = false;
      let sessionId = "";
      let elapsedMs = 0;
      let doubtCount = 0;
      const deletedPaths: string[] = [];
      let pendingSegments: any[] = [];
      let pendingDoubts: any[] = [];

      const emit = (event: string, data: any) => {
        for (const fn of listeners[event] || []) fn(data);
      };

      const makeSilentWavBlob = () => {
        const buf = new ArrayBuffer(44 + 3200);
        const view = new DataView(buf);
        const w = (off: number, s: string) => {
          for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
        };
        w(0, "RIFF");
        view.setUint32(4, 36 + 3200, true);
        w(8, "WAVE");
        w(12, "fmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, 16000, true);
        view.setUint32(28, 32000, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        w(36, "data");
        view.setUint32(40, 3200, true);
        return new Blob([buf], { type: "audio/wav" });
      };

      (window as any).__NATIVE_REC_DEBUG__ = {
        triggerNotificationDoubt: (atMs: number, label = "通知栏快捷疑问") => {
          doubtCount += 1;
          elapsedMs = atMs;
          const record = { sessionId, atMs, createdAtMs: Date.now(), label, doubtCount };
          emit("recordingTick", { sessionId, elapsedMs: atMs, amplitude: 0.24, doubtCount });
          emit("doubtMarked", record);
        },
        getDeletedPaths: () => deletedPaths,
      };

      (window as any).__SCHOLARPULSE_NATIVE_RECORDER__ = {
        async start(opts: { sessionId: string }) {
          active = true;
          sessionId = opts.sessionId;
          elapsedMs = 0;
          doubtCount = 0;
          pendingSegments = [];
          pendingDoubts = [];
          setTimeout(() => emit("recordingTick", { sessionId, elapsedMs: 3200, amplitude: 0.18, doubtCount }), 50);
          return { started: true, sessionId, notificationsGranted: true };
        },
        async stop() {
          active = false;
          const seg = {
            sessionId,
            filePath: "/data/cache/recordings/rec_sess_001.wav",
            fileName: "rec_sess_001.wav",
            mimeType: "audio/wav",
            startMs: 0,
            endMs: 14000,
            durationMs: 14000,
            sizeBytes: 3244,
            blob: makeSilentWavBlob(),
          };
          pendingSegments.push(seg);
          emit("recordingStopped", {
            sessionId,
            totalDurationMs: 14000,
            segments: [seg],
            doubts: [...pendingDoubts],
            reason: "user",
          });
          return { stopping: true };
        },
        async markDoubt(opts?: { label?: string }) {
          doubtCount += 1;
          emit("doubtMarked", {
            sessionId,
            atMs: elapsedMs || 4500,
            createdAtMs: Date.now(),
            label: opts?.label || "课堂疑问",
            doubtCount,
          });
          return { marked: true };
        },
        async getStatus() {
          return {
            active,
            sessionId,
            courseName: "高等数学",
            sessionTitle: "拉格朗日中值定理",
            offsetMs: 0,
            elapsedMs,
            startWallMs: Date.now(),
            doubtCount,
            pendingSegments: [...pendingSegments],
            pendingDoubts: [...pendingDoubts],
          };
        },
        async drainPending() {
          const out = { segments: [...pendingSegments], doubts: [...pendingDoubts] };
          pendingSegments = [];
          pendingDoubts = [];
          return out;
        },
        async deleteSegmentFile(opts: { filePath: string }) {
          deletedPaths.push(opts.filePath);
          return { deleted: true };
        },
        async addListener(eventName: string, fn: (data: any) => void) {
          listeners[eventName] = listeners[eventName] || [];
          listeners[eventName].push(fn);
          return {
            remove: async () => {
              listeners[eventName] = (listeners[eventName] || []).filter((cb) => cb !== fn);
            },
          };
        },
      };
    });

    await page.goto("/capture");
    await expect(page.getByTestId("capture-context-title")).toContainText("拉格朗日中值定理");

    // 1) 点击开始录音 -> 启动原生后台保活服务
    await page.getByTestId("start-capture").click();
    await expect(page.getByTestId("native-bg-keepalive-badge")).toBeVisible();
    await expect(page.getByTestId("capture-status-label")).toHaveText("正在录音");
    await expect(page.getByTestId("capture-mark-doubt")).toBeVisible();

    // 2) 模拟切后台/锁屏/打开相机拍板书 -> 录音绝不中断！
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("scholarpulse:app-active", { detail: { isActive: false } }));
    });
    await page.waitForTimeout(150);
    await expect(page.getByTestId("capture-status-label")).toHaveText("正在录音");
    await expect(page.getByTestId("native-bg-keepalive-badge")).toBeVisible();

    // 3) 模拟在 Android 通知栏点击「记疑问」按钮 -> 实时写入疑问并显示在页面时间轴！
    await page.evaluate(() => {
      (window as any).__NATIVE_REC_DEBUG__.triggerNotificationDoubt(12500, "通知栏快捷疑问");
    });
    await expect(page.getByTestId("doubt-timeline")).toBeVisible();
    await expect(page.getByTestId("doubt-timeline")).toContainText("00:12");
    await expect(page.getByTestId("doubt-timeline")).toContainText("通知栏快捷疑问");

    // 4) 停止录音 -> WAV 分片上传 + 删除本地临时缓存 + 恢复 idle
    await page.getByTestId("stop-capture").click();
    await expect(page.getByTestId("capture-status-label")).toHaveText("打开即录 · 点击开始");
    await expect.poll(() => audioChunkUploads).toBeGreaterThanOrEqual(1);
    const deleted = await page.evaluate(() => (window as any).__NATIVE_REC_DEBUG__.getDeletedPaths());
    expect(deleted).toContain("/data/cache/recordings/rec_sess_001.wav");
  });
});
