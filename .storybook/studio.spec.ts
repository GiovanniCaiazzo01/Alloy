import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:6006"
      ? route.continue()
      : route.abort(),
  );
});

async function story(page: Page, id: string, globals: string) {
  await page.goto(`/iframe.html?id=studio-${id}&viewMode=story&globals=${encodeURIComponent(globals)}`);
  await expect(page.locator("[data-studio-theme]")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await page.evaluate(() => document.fonts.check("14px Inter"))).toBe(true);
}

async function checkFit(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => innerWidth),
  );
}

for (const theme of ["light", "dark", "contrast"]) {
  test(`${theme} inspector and desktop toolbar`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await story(page, "controls--narrow", `theme:${theme}`);
    await expect(page.locator("[data-studio-theme]")).toHaveAttribute("data-studio-theme", theme);
    await page.keyboard.press("Tab");
    const hex = page.getByRole("textbox", { name: "HEX" });
    await expect(hex).toBeFocused();
    await expect(hex).toHaveCSS("outline-style", "solid");
    await hex.fill("#abcdef");
    await hex.press("Escape");
    await expect(hex).toHaveValue("#FFC404");
    await hex.fill("#123abc");
    await hex.press("Enter");
    await expect(page.getByLabel("Saved color")).toHaveText("#123ABC");
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await checkFit(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await story(page, "controls--desktop", `theme:${theme}`);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("radio", { name: "Select" })).toBeFocused();
    await expect(page.locator("label").filter({ hasText: "Select" })).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Pan" })).toBeChecked();
    await expect(page.getByLabel("Active tool")).toHaveText("Pan");
    await expect(page.locator("label").filter({ hasText: "Pan" })).toHaveCSS("transition-duration", "0s");
    await checkFit(page);
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Active tool")).toHaveText("Frame");
    await checkFit(page);
  });
}

test("dialog keyboard activation, dismissal and focus return", async ({ page }) => {
  await story(page, "surfaces--dialog", "theme:dark");
  const trigger = page.getByRole("button", { name: "Grid settings" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Close dialog")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Show grid" })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page.getByText("Grid hidden")).toBeVisible();
});

for (const [fixture, count] of [["Demo data", 2], ["Worst case", 4], ["One", 1], ["Empty", 0], ["1000 rows", 1000]] as const) {
  test(`Signal table with ${fixture}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await story(page, "surfaces--table", `theme:dark;fixture:${fixture}`);
    await expect(page.getByRole("rowheader")).toHaveCount(count);
    if (!count) await expect(page.getByText("No connections")).toBeVisible();
    if (fixture === "Worst case") await expect(page.getByText("Unlinked")).toBeVisible();
    await checkFit(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await checkFit(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkFit(page);
  });
}

test("keyboard skips disabled controls and toggles Inspect", async ({ page }) => {
  await story(page, "controls--states", "theme:contrast");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  const inspect = page.getByRole("button", { name: "Inspect" });
  await page.keyboard.press("Tab");
  await expect(inspect).toBeFocused();
  await expect(inspect).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(inspect).toHaveAttribute("aria-pressed", "false");
});

test("tool selection responds during motion and tracks preference changes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await story(page, "controls--desktop", "theme:light");
  const pan = page.locator("label").filter({ hasText: "Pan" });
  await expect(pan).toHaveCSS("transition-duration", "0.14s");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  expect(await page.getByLabel("Active tool").textContent()).toBe("Pan");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(pan).toHaveCSS("transition-duration", "0s");
});

test("workspace graph fits sparse, long and dense role lists", async ({ page }) => {
  // Each count includes the start node. A thousand roles start as one group.
  for (const [fixture, count] of [["Demo data", 3], ["Worst case", 4], ["Empty", 1], ["One", 2], ["1000 rows", 2]] as const) {
    await page.setViewportSize({ width: 320, height: 740 });
    await story(page, "workspace--graph", `theme:dark;fixture:${fixture}`);
    await expect(page.locator(".impactNode")).toHaveCount(count);
    if (fixture === "Empty") await expect(page.getByText("No links in this direction.")).toBeVisible();
    if (fixture === "1000 rows") {
      await page.getByRole("button", { name: /^surface Role × 1000/ }).press("Enter");
      await expect(page.locator(".impactNode")).toHaveCount(1001);
    }
    await checkFit(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await checkFit(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkFit(page);
  }
});
