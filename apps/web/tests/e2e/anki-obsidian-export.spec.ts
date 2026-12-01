import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Anki (.apkg) & Obsidian Markdown Vault Interop Export", () => {
  test("390px flow: /flashcards direct Anki .apkg export + /notes Obsidian/Anki sheet (light & dark)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const requestedUrls: string[] = [];

    const courses = [
      {
        id: "c-math",
        name: "高等数学（上）",
        code: "MATH101",
        term: "2026秋",
        disciplineCategory: "science",
        isArchived: false,
      },
    ];
    const sessions = [
      {
        id: "sess-1",
        courseId: "c-math",
        courseName: "高等数学（上）",
        title: "泰勒展开与拉格朗日余项",
        sessionMode: "lecture",
        status: "compiled",
        noteBlockCount: 8,
        needsReviewCount: 1,
        startedAt: "2026-11-28T01:00:00Z",
      },
    ];
    const flashcards = [
      {
        id: "fc-1",
        sessionId: "sess-1",
        courseId: "c-math",
        frontMd: "写出 $e^x$ 的拉格朗日余项",
        backMd: "$$R_n(x) = \\frac{e^{\\xi}}{(n+1)!}x^{n+1}$$",
        tags: ["泰勒公式"],
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
        nextReviewAt: "2026-11-27T00:00:00Z",
        createdAt: "2026-11-26T00:00:00Z",
      },
    ];

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (r) => r.fulfill({ json: courses }));
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (r) => r.fulfill({ json: sessions }));
    await page.route(/\/api\/(v1\/)?sessions\/sess-1\/detail(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          session: sessions[0],
          audioSegments: [],
          snapshots: [],
          noteBlocks: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?flashcards(?:\?.*)?$/, (r) =>
      r.fulfill({ json: flashcards }),
    );
    await page.route(/\/api\/(v1\/)?export\/anki\.apkg(?:\?.*)?$/, async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        body: Buffer.from("PK\x03\x04mock-apkg-bytes"),
      });
    });
    await page.route(/\/api\/(v1\/)?export\/obsidian\.zip(?:\?.*)?$/, async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "application/zip",
        body: Buffer.from("PK\x03\x04mock-obsidian-vault-zip"),
      });
    });

    // 1. /flashcards: 1-tap export to Anki (.apkg)
    await page.goto("/flashcards");
    await expect(page.getByTestId("flashcards-export-anki")).toBeVisible();
    await page.getByTestId("flashcards-export-anki").click();
    await expect(page.getByText("已生成 Anki 牌组包")).toBeVisible();
    expect(requestedUrls.some((u) => u.includes("/export/anki.apkg"))).toBe(true);

    // Verify 390px layout health
    const fcOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(fcOverflow).toBe(true);

    // 2. /notes: open Obsidian / Anki export sheet -> export Obsidian Vault ZIP + Anki .apkg
    await page.goto("/notes");
    await expect(page.getByTestId("notes-export-obsidian")).toBeVisible();
    await page.getByTestId("notes-export-obsidian").click();
    const dialog = page.getByTestId("export-interop-dialog");
    await expect(dialog).toBeVisible();

    await page.screenshot({ path: `${ARTIFACT_DIR}/export-interop-390.png`, fullPage: false });

    await page.getByTestId("interop-export-obsidian-btn").click();
    await expect(page.getByTestId("interop-export-status")).toContainText("Obsidian 知识库 ZIP 已开始导出");
    expect(requestedUrls.some((u) => u.includes("/export/obsidian.zip"))).toBe(true);

    // Switch dark mode to verify export sheet dark contrast too!
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => {
      window.localStorage.setItem("scholarpulse-theme", "dark");
      document.documentElement.classList.add("dark");
    });
    await page.waitForTimeout(120);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-export-interop-390.png`, fullPage: false });

    await page.getByTestId("interop-export-anki-btn").click();
    await expect(page.getByTestId("interop-export-status")).toContainText("Anki 牌组包（.apkg）已开始导出");
  });
});
