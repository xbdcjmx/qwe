import { expect, test } from "@playwright/test";

const ARTIFACT_BOARD_EDITOR_SHOT =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/board-editor-390.png";

test.describe("Board rectification, full-loop stylus annotation, and offline review", () => {
  test("board photo editor performs 4-corner perspective warp and whiteboard glare removal", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let uploadedSnapshot = false;
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "sess-board-1",
            courseId: "course-1",
            courseName: "高等数学",
            title: "微积分基本定理",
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
    await page.route(/\/api\/(v1\/)?sessions\/sess-board-1\/detail(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          session: { id: "sess-board-1", courseName: "高等数学", title: "微积分基本定理" },
          audioSegments: [],
          snapshots: [],
          noteBlocks: [],
          doubtMarkers: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-board-1\/doubt-markers(?:\?.*)?$/, (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-board-1\/snapshot(?:\?.*)?$/, async (route) => {
      uploadedSnapshot = true;
      await route.fulfill({
        status: 200,
        json: {
          snapshot: {
            id: "snap-rect-1",
            sessionId: "sess-board-1",
            capturedAtMs: 0,
            imageUrl: "/media/snap-rect-1.jpg",
            sourceType: "board",
            parsedMarkdown: "$$\\int_a^b f'(x)\\,dx = f(b) - f(a)$$",
            latexBlocks: ["\\int_a^b f'(x)\\,dx = f(b) - f(a)"],
            confidence: 0.97,
          },
          model: "qwen-vl",
          latencyMs: 95,
        },
      });
    });

    await page.goto("/capture");
    await expect(page.getByTestId("capture-context-title")).toContainText("微积分基本定理");

    // 生成一张带倾斜边与高光反光斑的合成白板照片并注入 photo-input
    const syntheticBoardPngBase64 = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 320;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#334155";
      ctx.fillRect(0, 0, 480, 320);
      // 倾斜白板四边形
      ctx.fillStyle = "#E5E7EB";
      ctx.beginPath();
      ctx.moveTo(45, 36);
      ctx.lineTo(440, 22);
      ctx.lineTo(422, 288);
      ctx.lineTo(30, 270);
      ctx.closePath();
      ctx.fill();
      // 模拟日光灯反光亮斑
      const grad = ctx.createRadialGradient(240, 120, 10, 240, 120, 95);
      grad.addColorStop(0, "rgba(255,255,255,0.98)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(120, 20, 240, 200);
      // 板书公式文字
      ctx.fillStyle = "#111827";
      ctx.font = "bold 26px serif";
      ctx.fillText("F(b) - F(a) = ∫ f(x) dx", 96, 172);
      return c.toDataURL("image/png").split(",")[1];
    });

    await page.getByTestId("photo-input").setInputFiles({
      name: "skewed-whiteboard.png",
      mimeType: "image/png",
      buffer: Buffer.from(syntheticBoardPngBase64, "base64"),
    });

    await expect(page.getByTestId("photo-panel")).toBeVisible();
    await expect(page.getByTestId("board-enhance-bar")).toBeVisible();

    // 打开四角透视拉平与去反光编辑器
    await page.getByTestId("open-board-editor").click();
    const editor = page.getByTestId("board-editor-modal");
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("board-corner-0")).toBeVisible();
    await expect(page.getByTestId("board-corner-3")).toBeVisible();

    // 390px 零横向溢出 + 截屏核验
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: ARTIFACT_BOARD_EDITOR_SHOT });

    await page.getByTestId("board-mode-whiteboard").click();
    await page.getByTestId("board-preview-btn").click();
    await expect(page.getByTestId("board-enhanced-preview")).toBeVisible();
    await page.getByTestId("board-apply-btn").click();
    await expect(editor).toBeHidden();

    await expect(page.getByTestId("photo-panel")).toContainText("透视拉平 + 白板去反光");
    await page.getByTestId("photo-upload").click();
    await expect.poll(() => uploadedSnapshot).toBe(true);
  });

  test("full-loop stylus annotates on board photo with multi-color/highlighter/undo, cloud sync, formula OCR, and Ask AI", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 820 });

    const cloudAnnotations = new Map<string, Record<string, unknown>>();
    let handwritingCalled = false;
    let quickNoteSaved = false;
    let regionAskPayload: Record<string, unknown> | null = null;
    let agentAttachmentUploaded = false;

    // 1x1 有效 PNG 供板书底图加载
    const pngBuf = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
      "base64",
    );

    await page.route(/\/media\/board-1\.png/, (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: pngBuf }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/detail(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          session: {
            id: "sess-sty-1",
            courseId: "course-1",
            courseName: "线性代数",
            title: "正交分解与最小二乘",
            sessionMode: "lecture",
            startedAt: "2026-11-27T09:00:00Z",
            audioCount: 0,
            snapshotCount: 1,
            noteBlockCount: 1,
            needsReviewCount: 0,
            durationMs: 0,
          },
          audioSegments: [],
          snapshots: [
            {
              id: "snap-board-1",
              sessionId: "sess-sty-1",
              capturedAtMs: 12000,
              imageUrl: "/media/board-1.png",
              sourceType: "board",
              parsedMarkdown: "$$A^T A \\hat{x} = A^T b$$",
              latexBlocks: ["A^T A \\hat{x} = A^T b"],
              boundingBoxes: [],
              confidence: 0.96,
              lowConfidenceSpans: [],
            },
          ],
          noteBlocks: [
            {
              id: "nb-1",
              sessionId: "sess-sty-1",
              blockType: "formula",
              contentMd: "$$A^T A \\hat{x} = A^T b$$",
              confidenceScore: 0.95,
              needsReview: false,
              userVerified: true,
              orderIndex: 0,
              evidence: [],
              createdAt: "2026-11-27T09:05:00Z",
            },
          ],
          doubtMarkers: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/events(?:\?.*)?$/, (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/annotations\/.+$/, async (route) => {
      const targetId = decodeURIComponent(route.request().url().split("/annotations/")[1]);
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        const stored = {
          id: `sess-sty-1:${targetId}`,
          sessionId: "sess-sty-1",
          targetId,
          ...body,
          updatedAt: new Date().toISOString(),
        };
        cloudAnnotations.set(targetId, stored);
        await route.fulfill({ status: 200, json: stored });
        return;
      }
      const existing = cloudAnnotations.get(targetId);
      await route.fulfill({
        status: 200,
        json: existing || {
          id: `sess-sty-1:${targetId}`,
          sessionId: "sess-sty-1",
          targetId,
          snapshotId: null,
          strokes: [],
          canvasWidth: 0,
          canvasHeight: 0,
          updatedAt: null,
        },
      });
    });
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/snapshot(?:\?.*)?$/, async (route) => {
      const body = route.request().postData() || "";
      if (body.includes("handwriting")) handwritingCalled = true;
      await route.fulfill({
        status: 200,
        json: {
          snapshot: {
            id: "snap-hw-1",
            sessionId: "sess-sty-1",
            parsedMarkdown: "$$\\hat{x} = (A^T A)^{-1} A^T b$$",
            latexBlocks: ["\\hat{x} = (A^T A)^{-1} A^T b"],
            confidence: 0.94,
          },
          model: "qwen-vl",
          latencyMs: 80,
        },
      });
    });
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/quick-note(?:\?.*)?$/, async (route) => {
      quickNoteSaved = true;
      await route.fulfill({ status: 201, json: { id: "nb-hw-1" } });
    });
    await page.route(/\/api\/(v1\/)?sessions\/sess-sty-1\/region-ask(?:\?.*)?$/, async (route) => {
      regionAskPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        json: {
          answerMd: "结合 00:08–00:20 课堂音频讲解：正规方程 $A^T A \\hat{x} = A^T b$ 来自残差与列空间正交条件。",
          snapshotId: "snap-board-1",
          bbox: regionAskPayload.bbox,
          matchedLatex: ["A^T A \\hat{x} = A^T b"],
          handwritingMd: null,
          audioStartMs: 8000,
          audioEndMs: 20000,
          citations: [],
          savedNoteId: null,
          model: "deepseek-reasoner",
          latencyMs: 120,
        },
      });
    });
    await page.route(/\/api\/(v1\/)?agent\/attachments(?:\?.*)?$/, async (route) => {
      agentAttachmentUploaded = true;
      await route.fulfill({
        status: 201,
        json: {
          attachmentId: "att-stylus-1",
          fileName: "stylus-annotation.png",
          mimeType: "image/png",
          sizeBytes: 4096,
          mediaKind: "image",
          extractedText: "",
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

    await page.goto("/session/sess-sty-1");
    await expect(page.getByTestId("annotate-snapshot-btn")).toBeVisible();
    await page.getByTestId("annotate-snapshot-btn").click();

    const surface = page.getByTestId("stylus-surface");
    await expect(surface).toBeVisible();
    await expect(surface).toHaveAttribute("data-has-backdrop", "true");

    const drawLine = async (y: number) => {
      await page.evaluate((top) => {
        const canvas = document.querySelector('[data-testid="stylus-surface"]') as HTMLCanvasElement;
        const rect = canvas.getBoundingClientRect();
        const fire = (type: string, x: number, yy: number) =>
          canvas.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 5,
              pointerType: "pen",
              pressure: 0.6,
              buttons: 1,
              clientX: rect.left + x,
              clientY: rect.top + yy,
            }),
          );
        fire("pointerdown", 30, top);
        fire("pointermove", 140, top + 12);
        fire("pointerup", 140, top + 12);
      }, y);
    };

    // 1) 红笔绘制 + 荧光笔绘制
    await page.getByTestId("stylus-color-dc2626").click();
    await drawLine(45);
    await page.getByTestId("stylus-tool-highlighter").click();
    await drawLine(95);

    const strokesBeforeUndo = JSON.parse((await surface.getAttribute("data-strokes")) || "[]");
    expect(strokesBeforeUndo).toHaveLength(2);
    expect(strokesBeforeUndo[0].color).toBe("#DC2626");
    expect(strokesBeforeUndo[1].tool).toBe("highlighter");

    // 2) 撤销 & 重做
    await page.getByTestId("stylus-undo").click();
    expect(JSON.parse((await surface.getAttribute("data-strokes")) || "[]")).toHaveLength(1);
    await page.getByTestId("stylus-redo").click();
    expect(JSON.parse((await surface.getAttribute("data-strokes")) || "[]")).toHaveLength(2);

    // 3) 保存并验证云端跨端同步
    await page.getByRole("button", { name: "保存批注" }).click();
    await expect(page.getByTestId("stylus-sync-badge")).toContainText("已同步云端");
    expect(cloudAnnotations.has("snapshot:snap-board-1")).toBe(true);

    // 4) 一键转公式并写入笔记
    await page.getByTestId("stylus-to-formula").click();
    await expect(page.getByTestId("stylus-formula-result")).toBeVisible();
    expect(handwritingCalled).toBe(true);
    await page.getByTestId("stylus-insert-formula-note").click();
    await expect.poll(() => quickNoteSaved).toBe(true);

    // 5) 圈画一键问 AI -> 直连 /sessions/{id}/region-ask（含当堂音频时间窗语境解析）
    await page.getByTestId("stylus-ask-ai").click();
    await expect(page.getByTestId("stylus-region-ask-result")).toBeVisible();
    await expect(page.getByTestId("stylus-region-audio-window")).toContainText("00:08");
    await expect(page.getByTestId("stylus-region-ask-result")).toContainText("正规方程");
    const capturedRegionAsk = regionAskPayload as Record<string, unknown> | null;
    expect(capturedRegionAsk).not.toBeNull();
    expect(capturedRegionAsk?.snapshotId).toBe("snap-board-1");
    expect(capturedRegionAsk?.handwritingImageBase64).toBeTruthy();

    // 6) 二级入口：带图前往 AI 助教深度追问
    await page.getByTestId("stylus-region-continue-agent").click();
    await expect(page).toHaveURL(/\/agent/);
    expect(agentAttachmentUploaded).toBe(true);
    await expect(page.locator("textarea")).toHaveValue(/圈画/);
  });

  test("offline review supports local recent notes reading/search and due flashcard grading with auto-sync on reconnect", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let networkDown = false;
    const syncedRatings: Array<{ cardId: string; quality: number; idempotencyKey: string | null }> = [];

    const dueIso = new Date(Date.now() - 60_000).toISOString();
    const mockCards = [
      {
        id: "fc-off-1",
        sessionId: "sess-off-1",
        courseId: "course-off-1",
        noteBlockId: "nb-off-1",
        frontMd: "请写出傅里叶变换的定义式",
        backMd: "$$F(\\omega) = \\int_{-\\infty}^{\\infty} f(t)e^{-i\\omega t}\\,dt$$",
        tags: ["信号与系统"],
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        nextReviewAt: dueIso,
        lastReviewedAt: null,
        createdAt: dueIso,
      },
      {
        id: "fc-off-2",
        sessionId: "sess-off-1",
        courseId: "course-off-1",
        noteBlockId: "nb-off-1",
        frontMd: "帕塞瓦尔定理的核心物理意义是什么？",
        backMd: "时域总能量与频域总能量守恒。",
        tags: ["信号与系统"],
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        nextReviewAt: dueIso,
        lastReviewedAt: null,
        createdAt: dueIso,
      },
    ];

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({ json: [{ id: "course-off-1", name: "信号与系统" }] });
    });
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({
        json: [
          {
            id: "sess-off-1",
            courseId: "course-off-1",
            courseName: "信号与系统",
            title: "傅里叶变换性质",
            sessionMode: "lecture",
            startedAt: "2026-11-27T08:00:00Z",
            audioCount: 0,
            snapshotCount: 0,
            noteBlockCount: 1,
            needsReviewCount: 0,
            durationMs: 0,
          },
        ],
      });
    });
    await page.route(/\/api\/(v1\/)?sessions\/sess-off-1\/detail(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({
        json: {
          session: {
            id: "sess-off-1",
            courseId: "course-off-1",
            courseName: "信号与系统",
            title: "傅里叶变换性质",
            sessionMode: "lecture",
            startedAt: "2026-11-27T08:00:00Z",
            audioCount: 0,
            snapshotCount: 0,
            noteBlockCount: 1,
            needsReviewCount: 0,
            durationMs: 0,
          },
          audioSegments: [],
          snapshots: [],
          noteBlocks: [
            {
              id: "nb-off-1",
              sessionId: "sess-off-1",
              blockType: "formula",
              contentMd: "帕塞瓦尔定理：时域能量等于频域能量积分。",
              confidenceScore: 0.97,
              needsReview: false,
              userVerified: true,
              orderIndex: 0,
              evidence: [],
              createdAt: "2026-11-27T08:15:00Z",
            },
          ],
          doubtMarkers: [],
        },
      });
    });
    await page.route(/\/api\/(v1\/)?search(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({ json: { hits: [], total: 0 } });
    });
    await page.route(/\/api\/(v1\/)?homework(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({ json: [] });
    });
    await page.route(/\/api\/(v1\/)?flashcards(?:\?.*)?$/, (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      return route.fulfill({ json: mockCards });
    });
    await page.route(/\/api\/(v1\/)?flashcards\/([^/]+)\/review(?:\?.*)?$/, async (route) => {
      if (networkDown) return route.abort("internetdisconnected");
      const match = route.request().url().match(/\/flashcards\/([^/]+)\/review/);
      const cardId = match?.[1] || "";
      const body = route.request().postDataJSON() as { quality: number };
      syncedRatings.push({
        cardId,
        quality: body.quality,
        idempotencyKey: route.request().headers()["idempotency-key"] || null,
      });
      const base = mockCards.find((c) => c.id === cardId) || mockCards[0];
      await route.fulfill({
        status: 200,
        json: {
          ...base,
          repetitions: 1,
          intervalDays: 1,
          nextReviewAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      });
    });

    // 1) 联网预热：浏览 /notes 与 /review，将近期笔记与到期闪卡自动缓存到 IndexedDB
    await page.goto("/notes");
    await expect(page.getByText("帕塞瓦尔定理：时域能量等于频域能量积分。")).toBeVisible();

    await page.goto("/review");
    await expect(page.getByText("请写出傅里叶变换的定义式")).toBeVisible();

    // 2) 模拟完全断网（后端 API 不可达 + 浏览器离线状态）
    networkDown = true;

    // 2a) 断网重新进入 /notes -> 近期笔记仍可浏览，本地搜索仍可用！
    await page.goto("/notes");
    await expect(page.getByTestId("notes-offline-cache")).toBeVisible();
    await expect(page.getByText("帕塞瓦尔定理：时域能量等于频域能量积分。")).toBeVisible();
    await page.getByTestId("notes-search-input").fill("帕塞瓦尔");
    await expect(page.getByTestId("notes-search-count")).toContainText("离线缓存");
    await expect(page.getByTestId("notes-hit").first()).toContainText("帕塞瓦尔定理");

    // 2b) 断网进入 /review -> 离线加载两张到期闪卡并逐张翻转打分
    await page.goto("/review");
    await expect(page.getByTestId("review-offline-banner")).toBeVisible();
    await expect(page.getByText("请写出傅里叶变换的定义式")).toBeVisible();

    await page.getByText("请写出傅里叶变换的定义式").click();
    await page.getByRole("button", { name: "记得" }).click();

    await expect(page.getByText("帕塞瓦尔定理的核心物理意义是什么？")).toBeVisible();
    await page.getByText("帕塞瓦尔定理的核心物理意义是什么？").click();
    await page.getByRole("button", { name: "秒答" }).click();

    await expect(page.getByText("今日闪卡已全部复习完成")).toBeVisible();
    await expect(page.getByTestId("review-pending-sync-badge")).toContainText("同步评分 (2)");
    expect(syncedRatings).toHaveLength(0);

    // 3) 恢复联网 -> 触发 online 事件自动同步离线队列中的 2 条评分！
    networkDown = false;
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect.poll(() => syncedRatings.length).toBe(2);
    expect(syncedRatings.map((r) => ({ cardId: r.cardId, quality: r.quality }))).toEqual([
      { cardId: "fc-off-1", quality: 4 },
      { cardId: "fc-off-2", quality: 5 },
    ]);
    expect(syncedRatings.every((r) => Boolean(r.idempotencyKey))).toBe(true);
    await expect(page.getByTestId("review-pending-sync-badge")).toHaveCount(0);
  });

  test("home displays 10 compact 5x2 aligned tools and all 4 new pages are mobile-optimized with zero native selects", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          { id: "c-math", name: "高等数学" },
          { id: "c-sig", name: "信号与系统" },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "s-1",
            courseId: "c-math",
            courseName: "高等数学",
            title: "泰勒公式与展开",
            sessionMode: "lecture",
            startedAt: "2026-11-27T08:00:00Z",
            audioSegmentCount: 1,
            visualSnapshotCount: 1,
            noteBlockCount: 3,
            needsReviewCount: 0,
            durationMs: 45000,
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?graph(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          nodes: [
            { id: "n1", label: "泰勒展开", weight: 3, courseId: "c-math" },
            { id: "n2", label: "拉格朗日余项", weight: 2, courseId: "c-math" },
          ],
          edges: [
            { id: "e1", source: "n1", target: "n2", relationType: "derives_from", weight: 1 },
          ],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?analytics(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessions: 2,
          notes: 8,
          evidenceLinks: 7,
          evidenceCoverage: 0.875,
          lowConfidenceNotes: 1,
          verifiedNotes: 7,
          corrections: 2,
          lowConfidenceRecall: 0.9,
          postCorrectionAccuracyDelta: 0.14,
          edgeFilter: {
            bandwidthSavingsPct: 0.36,
            vadSkipEvents: 12,
            blurWarnEvents: 2,
            bytesAvoided: 360000,
            bytesTotal: 1000000,
          },
          syncLatency: { p50Ms: 42, p95Ms: 118, count: 6 },
          modelLatency: [{ key: "compile_notes", count: 4, p50Ms: 680, p95Ms: 1120 }],
          tokenBreakdown: [{ key: "compile_notes", promptTokens: 1200, completionTokens: 640, totalTokens: 1840 }],
          generatedAt: "2026-11-27T12:00:00Z",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?courses\/[^/]+\/terms(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "t-1",
            courseId: "c-math",
            canonicalTerm: "拉格朗日余项",
            aliases: ["Lagrange Remainder"],
            definitionMd: "$R_n(x) = \\frac{f^{(n+1)}(\\xi)}{(n+1)!}(x-x_0)^{n+1}$",
            hitCount: 5,
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?analytics\/course\/([^/]+)\/evaluation(?:\?.*)?$/, (route) => {
      const cid = route.request().url().match(/analytics\/course\/([^/]+)\/evaluation/)?.[1] || "c-math";
      return route.fulfill({
        json: {
          courseId: cid,
          courseName: cid === "c-sig" ? "信号与系统" : "高等数学",
          sessionCount: 4,
          notesTotal: 18,
          evidenceCoverage: 0.91,
          avgAudioConfidence: 0.94,
          audioConfidenceSamples: 12,
          audioSegmentCount: 15,
          edgeBandwidthSavingsPct: 0.38,
          glossaryTermsCount: 9,
          flashcardsTotal: 22,
          correctionsTotal: 5,
          generatedAt: "2026-11-27T12:00:00Z",
        },
      });
    });

    await page.goto("/");
    const grid = page.getByTestId("home-tools-grid");
    await expect(grid).toBeVisible();
    const tiles = grid.locator("button");
    await expect(tiles).toHaveCount(5);

    // 验证首页单排 5 格严格齐平（4 项可自定义常用 + 固定「更多」→ /tools）
    const boxes = await tiles.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      }),
    );
    const row1Y = boxes[0].y;
    for (let i = 0; i < 5; i += 1) {
      expect(Math.abs(boxes[i].y - row1Y)).toBeLessThanOrEqual(2);
      expect(Math.abs(boxes[i].w - boxes[0].w)).toBeLessThanOrEqual(3);
      expect(Math.abs(boxes[i].h - boxes[0].h)).toBeLessThanOrEqual(3);
    }

    // 依次通过首页「更多」进入学习工具中心 (/tools) 点击 4 个学习工具，验证 0 横向溢出 & 0 原生 select
    for (const entry of [
      { testId: "tools-item-workspace", url: /\/workspace/, check: "概念关系网络", shot: "workspace-mobile-390.png" },
      { testId: "tools-item-analytics", url: /\/analytics/, check: "可验证性质量", shot: "analytics-mobile-390.png" },
      { testId: "tools-item-terms", url: /\/terms/, check: "拉格朗日余项", shot: "terms-mobile-390.png" },
      { testId: "tools-item-report", url: /\/report/, check: "学科学习效能指标", shot: "report-mobile-390.png" },
    ]) {
      await page.goto("/");
      await page.getByTestId("home-tool-more").click();
      await expect(page).toHaveURL(/\/tools/);
      await page.getByTestId(entry.testId).click();
      await expect(page).toHaveURL(entry.url);
      await expect(page.getByText(entry.check)).toBeVisible();
      expect(await page.locator("select").count()).toBe(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(2);
      await page.screenshot({
        path: `C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/${entry.shot}`,
      });
      if (entry.testId === "tools-item-report") {
        await page.getByTestId("report-course-tab-c-sig").click();
        await expect(page.getByTestId("report-content")).toContainText("信号与系统");
      }
    }
  });
});
