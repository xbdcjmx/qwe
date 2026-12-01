import { expect, test } from "@playwright/test";

test("a11y: single main, skip link, modal focus trap and restore", async ({ page }) => {
  await page.goto("/capture");
  await expect(page.getByTestId("main-content")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("main")).toHaveCount(1);

  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "跳到主要内容" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();

  const trigger = page.getByTestId("capture-quick-note");
  await expect(trigger).toBeEnabled({ timeout: 15000 });
  await trigger.click();

  const dialog = page.getByTestId("quick-note-drawer");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("quick-note-text")).toBeFocused();
  expect(
    await page.evaluate(
      () => (document.querySelector("[data-app-root]") as (HTMLElement & { inert: boolean }) | null)?.inert,
    ),
  ).toBe(true);

  await page.getByTestId("quick-note-save").focus();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="quick-note-drawer"]');
      return Boolean(panel && panel.contains(document.activeElement));
    }),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(
      () => (document.querySelector("[data-app-root]") as (HTMLElement & { inert: boolean }) | null)?.inert,
    ),
  ).toBe(false);
});