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

test("a library search and its variants work by keyboard in a narrow panel", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await story(page, "workspace--component-library", "theme:light");
  await page.getByRole("button", { name: "Text styles" }).click();
  await page.getByRole("searchbox", { name: "Search components" }).focus();
  await page.keyboard.type("routec");
  // The filter answers in the same frame as the key.
  expect(await page.getByRole("region", { name: "Component library" }).getByRole("button").allTextContents())
    .toEqual(["RouteCardsrc/RouteCard.tsx", "RouteCard"]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Light", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").first()).toHaveCSS("background-color", "rgb(24, 34, 30)");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");
  await checkFit(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await checkFit(page);
});

test("project components show the variants found in source", async ({ page }) => {
  for (const fixture of ["Demo data", "Worst case", "Empty", "One", "1000 rows"]) {
    await page.setViewportSize({ width: 320, height: 740 });
    await story(page, "workspace--component-library", `theme:contrast;fixture:${fixture}`);
    await checkFit(page);
    const library = page.getByRole("region", { name: "Component library" });
    if (fixture === "1000 rows") await expect(library.getByRole("status")).toHaveText("Showing 100 of 1000. Search to narrow the list.");
    if (fixture !== "Empty") {
      await library.getByRole("button").first().click();
      await expect(page.getByRole("region", { name: "Selected source" })).toBeVisible();
      await checkFit(page);
    }
    if (fixture === "Demo data") await expect(page.getByRole("row", { name: "density" })).toContainText("Inferred");
    await library.getByRole("searchbox").fill("nothing here");
    await expect(library.getByRole("status")).toHaveText("No component has that name.");
  }
});

test("the product keeps its colors when Alloy changes appearance", async ({ page }) => {
  const paint = () => page.getByRole("article").evaluateAll(cards => cards.flatMap(card =>
    [card, ...card.querySelectorAll("*")].map(el => {
      const { color, backgroundColor, borderColor, stroke } = getComputedStyle(el);
      return [color, backgroundColor, borderColor, stroke].join();
    })));
  await story(page, "workspace--component-library", "theme:light");
  const titanium = await paint();
  for (const theme of ["dark", "contrast"]) {
    await story(page, "workspace--component-library", `theme:${theme}`);
    expect(await paint()).toEqual(titanium);
  }
});

test("selection and focus look different and every state is readable", async ({ page }) => {
  for (const theme of ["light", "dark", "contrast"]) {
    await story(page, "states--all", `theme:${theme}`);
    const inspect = page.getByRole("button", { name: "Inspect" });
    await expect(inspect).toHaveCSS("outline-style", "none");
    await expect(inspect).toHaveCSS("box-shadow", /inset/);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(inspect).toBeFocused();
    await expect(inspect).toHaveCSS("outline-style", "solid");
    const [ring, mark] = await inspect.evaluate(el =>
      [getComputedStyle(el).outlineColor, getComputedStyle(el).boxShadow]);
    expect(mark).not.toContain(ring);
    const disabled = page.getByRole("button", { name: "Apply import" });
    expect(await disabled.evaluate(el => getComputedStyle(el).color !== getComputedStyle(el).backgroundColor)).toBe(true);
    for (const text of ["Partial results", "Disconnected", "permission denied", "1 name conflict", "Scan failed"])
      await expect(page.getByText(text).first()).toBeVisible();
    await page.getByRole("button", { name: "Copy hex" }).click();
    await expect(page.getByText("Copy denied")).toBeVisible();
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    expect(await page.evaluate(async () => {
      const { axe } = window as unknown as { axe: typeof import("axe-core") };
      return (await axe.run()).violations.filter(v => ["critical", "serious"].includes(v.impact ?? "")).map(v => v.id);
    })).toEqual([]);
  }
});

test("press feedback reverses midway and reduced motion ends it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await story(page, "states--all", "theme:light");
  const button = page.getByRole("button", { name: "Import", exact: true });
  await expect(button).toHaveCSS("transition-duration", "0.14s");
  // Slow the press down enough to observe an interruption.
  await page.evaluate(() => document.documentElement.style.setProperty("--motion", "2s"));
  const scale = () => button.evaluate(el => Number(getComputedStyle(el).scale.replace("none", "1")));
  await button.hover();
  await page.mouse.down();
  await expect.poll(scale).toBeLessThan(0.995);
  expect(await scale()).toBeGreaterThan(0.97);
  await page.mouse.up();
  await expect.poll(scale).toBe(1);
  await page.mouse.down();
  await expect.poll(scale).toBeLessThan(0.995);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await scale()).toBe(1);
  await expect(button).toHaveCSS("box-shadow", /inset/);
  await page.mouse.up();
  await expect(button).toHaveCSS("box-shadow", "none");
});

test("the return action never looks selected", async ({ page }) => {
  await story(page, "workspace--return", "theme:light");
  await expect(page.getByRole("button", { name: "Return to inspected element" })).toHaveCSS("background-color", "rgb(35, 36, 42)");
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  test("library rows and variants respond to a tap", async ({ page }) => {
    await story(page, "workspace--component-library", "theme:dark");
    const row = page.getByRole("button", { name: "Primary button" });
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.tap();
    await expect(page.getByRole("button", { name: "Edit background", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "RouteCard", exact: true }).tap();
    await page.getByRole("button", { name: "Dark", exact: true }).tap();
    await expect(page.getByRole("article").first()).toHaveCSS("background-color", "rgb(24, 34, 30)");
  });
});
