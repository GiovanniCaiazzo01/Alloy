import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("https://**", route => route.abort());
  await page.goto("./");
});

for (const width of [1440, 320]) {
  test.describe("Workspace at " + width, () => {
    const phone = width === 320;
    test.use({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone });
    test("restore view, selection, layout, tabs and focus", async ({ page }) => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const visit = async (name: string) => {
        if (phone) await page.getByLabel("View", { exact: true }).selectOption(name);
        else await button(name).click();
        await expect(page.locator(".studio")).toHaveAttribute("data-page", name);
      };
      if (!phone) {
        await page.getByLabel("Library width").press("End");
        await page.getByLabel("Inspector width").press("End");
      }
      await button("primary.700").click();
      await expect(page.locator(".selected h2")).toHaveText("primary.700");
      for (const name of ["Overview", "Components", "Graph", "Preview", "Audit", "Changes"]) {
        await visit(name);
        if (name === "Preview") {
          await page.getByLabel("Preview scene").selectOption("Dashboard");
          await button("Interact").click();
        } else {
          await expect(page.locator(".report")).toContainText("primary.700");
        }
        await page.reload();
        await expect(page.locator(".studio")).toHaveAttribute("data-page", name);
        await visit("Studio");
        await expect(page.locator(".selected h2")).toBeVisible();
        await expect(page.locator(".selected h2")).toHaveText("primary.700");
        if (phone) await expect(page.locator(".space > :visible")).toHaveCount(1);
      }
      if (phone) await button("Tokens").click();
      await page.locator(".group").filter({hasText:"Typography"}).click();
      await button("Focus mode").click();
      await page.reload();
      await expect(button("Focus mode")).toHaveAttribute("aria-pressed","true");
      await expect(page.locator("header")).toBeHidden();
      await expect(page.locator(".space > :visible")).toHaveCount(1);
      await button("Focus mode").click();
      await expect(page.locator(".group").filter({hasText:"Typography"})).toHaveAttribute("aria-pressed","true");
      if (phone) await button("Preview").click();
      else {
        await expect(page.locator(".library")).toHaveCSS("width","330px");
        await expect(page.locator(".inspector")).toHaveCSS("width","380px");
      }
      await expect(page.getByLabel("Preview scene")).toHaveValue("Dashboard");
      await expect(button("Interact")).toHaveAttribute("aria-pressed","true");
      await page.getByLabel("Language").selectOption("it");
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang","it");
      if (phone) await page.getByLabel("Vista", {exact:true}).selectOption({label:"Panoramica"});
      else await button("Panoramica").click();
      await expect(page.getByRole("heading",{name:"Panoramica"})).toBeVisible();
      expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
    });
  });
}

test("projects and branches keep separate presets and selections", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact:true });
  const project = "Aleksandra Wiśniewska-Kowalczyk · Biblioteca internazionale dei componenti";
  await page.getByRole("button",{name:/Open project/}).click();
  await button("Create design system").click();
  await page.getByLabel("Project name").fill(project);
  await button("Create design system").click();
  await button("primary.600").click();
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.fill("#AABBCC");
  await hex.press("Enter");
  await button("Create branch").click();
  await page.getByLabel("Branch name").fill("feature/localizzazione-piattaforma-internazionale");
  await page.getByRole("dialog").getByRole("button",{name:"Create branch"}).click();
  await button("primary.600").click();
  await expect(hex).toHaveValue("#AABBCC");
  await button("Manrope System").click();
  await page.getByText("Ocean Depths").click();
  await page.reload();
  await expect(button("Ocean Depths")).toBeVisible();
  await page.getByLabel("Branch",{exact:true}).selectOption({label:"main"});
  await expect(hex).toHaveValue("#AABBCC");
  await page.getByRole("button",{name:/Open project/}).click();
  await button("Explore demo").click();
  await expect(hex).toHaveValue("#FFC404");
  await page.setViewportSize({width:320,height:640});
  await page.getByRole("button",{name:/Open project/}).click();
  await button(project).click();
  await expect(page.locator(".selected h2")).toHaveText("primary.600");
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test("drag both panel dividers and restore the matrix tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [label, target] of [["Library width", 285], ["Inspector width", 930]] as const) {
    const handle = page.getByRole("separator", { name: label });
    const bounds = await handle.boundingBox();
    if (!bounds) throw Error(label + " is missing");
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
    await page.mouse.down();
    await page.mouse.move(target, bounds.y + 100, { steps: 4 });
    await page.mouse.up();
  }
  await page.getByLabel("Toggle matrix").click();
  await page.reload();
  await expect(page.locator(".library")).toHaveCSS("width", "285px");
  await expect(page.locator(".inspector")).toHaveCSS("width", "350px");
  await expect(page.getByRole("heading", { name: "Color matrix" })).toBeVisible();
});
