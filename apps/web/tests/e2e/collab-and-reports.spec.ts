import { expect, test } from "@playwright/test";

const AUTH_SESSION = {
  token: "test-token",
  mediaToken: "test-media-token",
  account: { id: "acc-1", username: "student", displayName: "主理人同学" },
};

test.describe("Group meeting share collaboration & multi-source evidence reports", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((session) => {
      window.localStorage.setItem("scholarpulse:auth", JSON.stringify(session));
    }, AUTH_SESSION);
  });

  test("Host shares meeting minutes, teammate checks action item & comments without login, and changes sync back to host", async ({ page }) => {
    const shareToken = "tok-team-collab-1234567890";
    let shareActive = false;
    const actionItems = [
      {
        id: "act-1",
        sessionId: "m-1",
        content: "完成数据预处理与归一化脚本",
        assignee: "小王",
        dueLabel: "周三前",
        done: false,
        checkedBy: "",
        checkedAt: null as string | null,
        orderIndex: 0,
        createdAt: "2026-11-27T10:00:00Z",
      },
      {
        id: "act-2",
        sessionId: "m-1",
        content: "整理消融实验结果表格",
        assignee: "小李",
        dueLabel: "周五前",
        done: false,
        checkedBy: "",
        checkedAt: null as string | null,
        orderIndex: 1,
        createdAt: "2026-11-27T10:01:00Z",
      },
    ];
    const comments: Array<Record<string, unknown>> = [];

    await page.route(/\/api\/(v1\/)?sessions\?sessionMode=meeting$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "m-1",
            courseId: "c-ml",
            courseName: "机器学习",
            title: "大作业第一次小组研讨",
            startedAt: "2026-11-27T10:00:00Z",
            endedAt: null,
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "meeting",
            noteBlockCount: 1,
            needsReviewCount: 0,
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?meetings\/m-1\/minutes(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessionId: "m-1",
          title: "大作业第一次小组研讨",
          transcript: "大家分工完成数据预处理和消融实验",
          minutesMd: "## 讨论要点\n- 对比 ResNet-18 与轻量 Transformer\n\n## 行动项\n- [ ] 小王：周三前完成数据预处理",
          audioSegments: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?meetings\/m-1\/collab(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessionId: "m-1",
          title: "大作业第一次小组研讨",
          shareToken: shareActive ? shareToken : null,
          shareActive,
          allowActionToggle: true,
          allowComments: true,
          actionItems,
          comments,
          updatedAt: "2026-11-27T10:05:00Z",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?meetings\/m-1\/share(?:\?.*)?$/, (route) => {
      if (route.request().method() === "POST") {
        shareActive = true;
        return route.fulfill({
          json: {
            sessionId: "m-1",
            title: "大作业第一次小组研讨",
            shareToken,
            shareActive: true,
            allowActionToggle: true,
            allowComments: true,
            actionItems,
            comments,
            updatedAt: "2026-11-27T10:06:00Z",
          },
        });
      }
      shareActive = false;
      return route.fulfill({ json: { deleted: true, id: "m-1" } });
    });

    // Public teammate share routes
    await page.route(new RegExp(`/api/(v1/)?share/meetings/${shareToken}$`), (route) =>
      route.fulfill({
        json: {
          shareToken,
          sessionId: "m-1",
          title: "大作业第一次小组研讨",
          minutesMd: "## 讨论要点\n- 对比 ResNet-18 与轻量 Transformer\n\n## 行动项\n- [ ] 小王：周三前完成数据预处理",
          allowActionToggle: true,
          allowComments: true,
          actionItems,
          comments,
          updatedAt: "2026-11-27T10:06:00Z",
        },
      }),
    );
    await page.route(new RegExp(`/api/(v1/)?share/meetings/${shareToken}/actions/act-1$`), (route) => {
      const body = route.request().postDataJSON();
      actionItems[0].done = Boolean(body.done);
      actionItems[0].checkedBy = body.actorName || "组员";
      actionItems[0].checkedAt = "2026-11-27T10:10:00Z";
      return route.fulfill({ json: actionItems[0] });
    });
    await page.route(new RegExp(`/api/(v1/)?share/meetings/${shareToken}/comments$`), (route) => {
      const body = route.request().postDataJSON();
      const created = {
        id: "cm-1",
        sessionId: "m-1",
        authorName: body.authorName,
        sectionRef: body.sectionRef || "行动项",
        content: body.content,
        source: "guest",
        createdAt: "2026-11-27T10:11:00Z",
      };
      comments.unshift(created);
      return route.fulfill({ status: 201, json: created });
    });

    // 1) Host opens /meetings -> 分享协作 -> generates share link
    await page.goto("/meetings?id=m-1");
    await page.getByTestId("meeting-tab-collab").click();
    await page.getByTestId("meeting-share-create-btn").click();
    await expect(page.getByTestId("meeting-share-active-box")).toBeVisible();
    await expect(page.getByTestId("meeting-share-url")).toContainText(shareToken);

    // 2) Navigate to public teammate share view -> check action & post comment
    await page.getByTestId("meeting-share-open-guest").click();
    await expect(page).toHaveURL(new RegExp(`/share/meeting/${shareToken}`));
    await expect(page.getByTestId("guest-minutes-body")).toContainText("ResNet-18");

    await page.getByTestId("guest-name-input").fill("小王");
    await page.getByTestId("guest-action-toggle-act-1").click();
    await expect(page.getByTestId("guest-share-notice")).toContainText("小王");

    await page.getByTestId("guest-comment-input").fill("数据归一化脚本已提交并验证通过");
    await page.getByTestId("guest-comment-submit").click();
    await expect(page.getByTestId("guest-comments-list")).toContainText("数据归一化脚本已提交并验证通过");

    expect(await page.locator("select").count()).toBe(0);
    const guestOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(guestOverflow).toBeLessThanOrEqual(2);
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/meeting-share-guest-390.png",
    });

    // 3) Return to host /meetings -> verify teammate's action checkmark & comment synced back!
    await page.goto("/meetings?id=m-1");
    await page.getByTestId("meeting-tab-collab").click();
    await expect(page.getByTestId("host-action-items-list")).toContainText("由 小王 勾选");
    await expect(page.getByTestId("host-comments-list")).toContainText("数据归一化脚本已提交并验证通过");
  });

  test("Multi-source report studio combines notes, courseware, and meetings into clickable [Evidence] draft with DOCX/MD export", async ({ page }) => {
    await page.route(/\/api\/(v1\/)?reports\/sources(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessions: [
            { id: "s-math-1", kind: "session", courseId: "c-math", courseName: "高等数学", title: "梯度与极值理论", meta: "课堂笔记 · 高等数学" },
          ],
          courseware: [
            { id: "cw-1", kind: "courseware", courseId: "c-ml", courseName: "机器学习", title: "最优化方法讲义", meta: "PPTX · 12 页 · v1" },
          ],
          meetings: [
            { id: "m-1", kind: "meeting", courseId: "c-ml", courseName: "机器学习", title: "优化器对比研讨", meta: "小组研讨 · 机器学习" },
          ],
          topics: [
            { id: "topic-1", title: "最优化实验项目", kind: "project", sessionIds: ["s-math-1"], coursewareIds: ["cw-1"], meetingIds: ["m-1"] },
          ],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?reports(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));

    const generatedReport = {
      id: "rep-1",
      title: "最优化算法跨课实验报告",
      reportType: "lab_report",
      topicId: "topic-1",
      evidenceCount: 3,
      sourceCounts: { sessions: 1, courseware: 1, meetings: 1 },
      model: "local-synthesizer",
      usedLlm: false,
      createdAt: "2026-11-27T12:00:00Z",
      updatedAt: "2026-11-27T12:00:00Z",
      sessionIds: ["s-math-1"],
      coursewareIds: ["cw-1"],
      meetingIds: ["m-1"],
      contentMd:
        "# 最优化算法跨课实验报告\n\n" +
        "## 一、理论推导\n多元函数沿梯度 $\\nabla f(x)$ 方向增长最快 [E1]，结合课件梯度下降更新公式 $w_{t+1} = w_t - \\eta \\nabla L(w_t)$ [E2]。\n\n" +
        "## 二、小组实验结论\n小组研讨确定采用 AdamW 作为主基线并完成消融实验 [E3]。",
      evidences: [
        {
          label: "E1",
          sourceType: "note",
          sourceId: "nb-1",
          courseName: "高等数学",
          title: "梯度方向定理",
          locator: "课堂笔记 #1",
          excerpt: "多元函数沿梯度方向增长最快，驻点满足梯度为零。",
          href: "/session/s-math-1?noteId=nb-1",
        },
        {
          label: "E2",
          sourceType: "courseware",
          sourceId: "cw-1",
          courseName: "机器学习",
          title: "最优化方法讲义 · Gradient Descent",
          locator: "课件 P1",
          excerpt: "w_{t+1} = w_t - η ∇L(w_t)",
          href: "/courseware?id=cw-1",
        },
        {
          label: "E3",
          sourceType: "meeting",
          sourceId: "m-1",
          courseName: "机器学习",
          title: "优化器对比研讨",
          locator: "研讨纪要 第1节",
          excerpt: "采用 AdamW 作为主基线，周五前提交消融曲线。",
          href: "/meetings?id=m-1",
        },
      ],
    };

    await page.route(/\/api\/(v1\/)?reports\/generate(?:\?.*)?$/, (route) =>
      route.fulfill({ status: 201, json: generatedReport }),
    );
    let docxFetched = false;
    let mdFetched = false;
    await page.route(/\/api\/(v1\/)?reports\/rep-1\.docx(?:\?.*)?$/, (route) => {
      docxFetched = true;
      return route.fulfill({
        status: 200,
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        body: Buffer.from("PK\x03\x04fake-docx"),
      });
    });
    await page.route(/\/api\/(v1\/)?reports\/rep-1\.md(?:\?.*)?$/, (route) => {
      mdFetched = true;
      return route.fulfill({
        status: 200,
        contentType: "text/markdown; charset=utf-8",
        body: "# 最优化算法跨课实验报告\n[^E1]: 高等数学",
      });
    });

    await page.goto("/reports/compose");
    await expect(page.getByTestId("report-topic-preset-topic-1")).toBeVisible();
    // 1-tap select all multi-course sources via topic preset
    await page.getByTestId("report-topic-preset-topic-1").click();
    await expect(page.getByTestId("report-selected-count")).toContainText("已选 3 项");

    // Generate report
    await page.getByTestId("report-generate-btn").click();
    await expect(page.getByTestId("report-rendered-body")).toContainText("最优化算法跨课实验报告");

    // Click inline [E2] and [E3] evidence pills and verify active traceability card updates with deep link
    await page.getByTestId("evidence-pill-E2").first().click();
    await expect(page.getByTestId("active-evidence-card")).toContainText("课件 P1");
    await expect(page.getByTestId("active-evidence-jump")).toHaveAttribute("href", "/courseware?id=cw-1");

    await page.getByTestId("evidence-pill-E3").first().click();
    await expect(page.getByTestId("active-evidence-card")).toContainText("优化器对比研讨");
    await expect(page.getByTestId("active-evidence-jump")).toHaveAttribute("href", "/meetings?id=m-1");

    // Trigger both DOCX and MD exports
    await page.getByTestId("report-export-docx").click();
    await expect.poll(() => docxFetched).toBe(true);
    await page.getByTestId("report-export-md").click();
    await expect.poll(() => mdFetched).toBe(true);

    expect(await page.locator("select").count()).toBe(0);
    const repOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(repOverflow).toBeLessThanOrEqual(2);
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/report-compose-390.png",
    });
  });
});
