import { expect, test } from "@playwright/test";

const viewports = [
  { name: "phone-390x844", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "tablet-1024x768", width: 1024, height: 768, isMobile: false, hasTouch: true },
  { name: "desktop-1440x900", width: 1440, height: 900, isMobile: false, hasTouch: false },
];

const routes = [
  { name: "home", path: "/", formula: false },
  { name: "notes", path: "/notes", formula: false },
  { name: "capture", path: "/capture", formula: false },
  { name: "review", path: "/review", formula: false },
  { name: "settings", path: "/settings", formula: false },
  { name: "session", path: "/session/{id}", formula: true },
  { name: "workspace", path: "/workspace", formula: false },
  { name: "analytics", path: "/analytics", formula: false },
];

let sessionId = "";

test.beforeAll(async ({ request }) => {
  let response = await request.get("http://127.0.0.1:8000/api/v1/sessions").catch(() => null);
  if (!response || !response.ok()) {
    response = await request.get("http://127.0.0.1:8000/api/sessions");
  }
  expect(response.ok()).toBeTruthy();
  const sessions = (await response.json()) as Array<{ id: string }>;
  expect(sessions.length, "responsive 门禁需要至少一个真实课堂").toBeGreaterThan(0);
  sessionId = sessions[0].id;
});

for (const viewport of viewports) {
  test.describe(viewport.name, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.isMobile,
      hasTouch: viewport.hasTouch,
    });

    for (const route of routes) {
      test(`${viewport.name} ${route.name}: zero console/pageerror and no overflow`, async ({ page }) => {
        const errors: string[] = [];
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(`console: ${message.text()}`);
        });
        page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

        const path = route.path.replace("{id}", sessionId);
        await page.goto(path);

        // 主内容 4s 内可见（替代固定 waitForTimeout）
        const main = page.locator('[data-testid="main-content"], main').first();
        await expect(main).toBeVisible({ timeout: 4000 });

        if (route.formula) {
          await expect(page.locator(".katex").first()).toBeVisible({ timeout: 10000 });
          await expect
            .poll(async () => page.locator(".katex-error").count(), {
              message: `KaTeX errors on ${path} at ${viewport.name}`,
              timeout: 8000,
            })
            .toBe(0);
        }

        await expect
          .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
            message: `horizontal overflow on ${path} at ${viewport.name}`,
            timeout: 8000,
          })
          .toBeLessThanOrEqual(2);

        expect(errors, `console/page errors on ${path} at ${viewport.name}:\n${errors.join("\n")}`).toEqual([]);
      });
    }
  });
}