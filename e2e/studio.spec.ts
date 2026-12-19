import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.route("https://**", (route) => route.abort());
  await page.goto("./");
});
for (const width of [320, 390, 768, 1024, 1280, 1440])
  test("edit through scene " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    if (width < 761) await button("Preview").click();
    const login = button("Login");
    await login.click();
    await button("Edit primary.500").click();
    const hex = page.getByLabel("HEX", { exact: true });
    await hex.fill("#6754ee");
    await hex.press("Enter");
    if (width < 761) await button("Preview").click();
    await expect(login).toHaveCSS("background-color", "rgb(103, 84, 238)");
    await button("Undo").click();
    await expect(login).toHaveCSS("background-color", "rgb(255, 196, 4)");
    await button("Redo").click();
    await page.reload();
    if (width < 761) await button("Preview").click();
    await expect(login).toHaveCSS("background-color", "rgb(103, 84, 238)");
    await button("Export").click();
    await expect(page.getByLabel("Export output")).toHaveValue(
      /--color-primary-500: #6754ee/,
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button("Export")).toBeFocused();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
  });
test("rename, remove and undo", async ({ page }) => {
  await page
    .getByText("background-brand-primary", { exact: true })
    .first()
    .click();
  const name = page.getByLabel("Role name");
  await name.pressSequentially("xyz");
  await expect(name).toBeFocused();
  await name.press("Enter");
  await page.getByLabel("Delete selection").click();
  await page.getByText("Confirm removal").click();
  await page.getByLabel("Undo").click();
  await expect(name).toHaveValue(/xyz/);
});
test("invalid import is reversible and clipboard failure is visible", async ({
  page,
  context,
}) => {
  await context.clearPermissions();
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(Error()) },
    }),
  );
  await page.getByLabel("Import", { exact: true }).click();
  await page.getByLabel("Token JSON").fill("{");
  await expect(page.getByText("Apply import")).toBeDisabled();
  await page
    .getByLabel("Token JSON")
    .fill('{"primitives":{"primary":{"500":"#3388ff"}}}');
  await page.getByText("Apply import").click();
  await expect(page.getByLabel("HEX", { exact: true })).toHaveValue("#3388FF");
  await page.getByLabel("Copy CSS").click();
  await expect(page.getByText("Copy denied")).toBeVisible();
  await page.getByLabel("Undo").click();
  await expect(page.getByLabel("HEX", { exact: true })).toHaveValue("#FFC404");
});
test("swap preset, restore and keep changes across invalid edits", async ({
  page,
}) => {
  const hex = page.getByLabel("HEX", { exact: true });
  await hex.fill("#abc123");
  await hex.press("Enter");
  await page.getByRole("button", { name: "Manrope System" }).click();
  await page.getByText("Ocean Depths").click();
  await page.getByLabel("Undo").click();
  await expect(hex).toHaveValue("#ABC123");
  await hex.fill("#");
  await hex.press("Enter");
  await expect(hex).toHaveValue("#ABC123");
});
test("accessible studio on desktop and phone", async ({ page }) => {
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const issues = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
      const scan = await axe.run();
      return scan.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => v.id);
    });
    expect(issues).toEqual([]);
  }
});
