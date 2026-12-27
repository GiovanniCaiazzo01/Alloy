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
        else await page.locator(".destinations").getByText(name, { exact: true }).click();
        await expect(page.locator(".studio")).toHaveAttribute("data-page", name);
      };
      if (!phone) {
        await page.getByLabel("Library width").press("End");
        await page.getByLabel("Inspector width").press("End");
      }
      if (phone) await button("Tokens").click();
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
      await button("Scene").click();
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
  await page.getByRole("button", { name: "Scene", exact: true }).click();
  await page.getByLabel("Toggle matrix").click();
  await page.reload();
  await expect(page.locator(".library")).toHaveCSS("width", "285px");
  await expect(page.locator(".inspector")).toHaveCSS("width", "350px");
  await expect(page.getByRole("heading", { name: "Color matrix" })).toBeVisible();
});

test("the draft stays in the header of every view and after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const header = page.locator("header");
  const hex = page.getByLabel("HEX", { exact: true });
  await expect(header.getByRole("button", { name: /^Draft/ })).toHaveCount(0);
  await hex.fill("#123456");
  await hex.press("Enter");
  await button("primary.700").click();
  await hex.fill("#654321");
  await hex.press("Enter");
  const draft = button("Draft primary.700 · #997602 → #654321 · 1 more");
  for (const name of ["Overview", "Components", "Graph", "Preview", "Audit", "Changes", "Studio"]) {
    await page.locator(".destinations").getByText(name, { exact: true }).click();
    await expect(draft).toBeInViewport({ ratio: 1 });
  }
  await button("Focus mode").click();
  await page.reload();
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(button("Undo")).toBeHidden();
  await button("Focus mode").click();
  await button("primary.500").click();
  await button("Draft primary.500 · #ffc404 → #123456 · 1 more").click();
  await expect(page.getByRole("heading", { name: "Changes" })).toBeVisible();
  // Another branch has its own draft.
  await button("Create branch").click();
  await page.getByLabel("Branch name").fill("second");
  await page.getByRole("dialog").getByRole("button", { name: "Create branch" }).click();
  await expect(header.getByRole("button", { name: /^Draft/ })).toHaveCount(0);
  await page.getByLabel("Branch", { exact: true }).selectOption({ label: "main" });
  await expect(header.getByRole("button", { name: /^Draft/ })).toBeVisible();
});

test("one color drag is one undo action", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const box = (await page.locator(".react-colorful__saturation").boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 8 });
  // The header follows the drag before it ends.
  await expect(page.locator("header").getByRole("button", { name: /^Draft primary\.500/ })).toBeVisible();
  await expect(button("Undo")).toBeDisabled();
  await page.mouse.up();
  await button("Undo").click();
  await expect(page.getByLabel("HEX", { exact: true })).toHaveValue("#FFC404");
  await expect(button("Undo")).toBeDisabled();
});

test("the appearance of Alloy is saved and never recolors the product", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Scene", exact: true }).click();
  const sample = page.locator(".sample");
  const paint = () => sample.evaluate(el => [el, ...el.querySelectorAll("*")].map(node => {
    const { color, backgroundColor, borderColor } = getComputedStyle(node);
    return [color, backgroundColor, borderColor].join();
  }));
  await expect(sample).toBeVisible();
  const before = await paint();
  const look = page.getByLabel("Alloy appearance");
  for (const [name, surface] of [["Graphite", "rgb(28, 29, 35)"], ["High Contrast", "rgb(0, 0, 0)"]]) {
    await look.selectOption(name);
    await expect(page.locator("html")).toHaveCSS("background-color", surface);
    expect(await paint()).toEqual(before);
    await page.reload();
    await expect(page.locator("html")).toHaveCSS("background-color", surface);
  }
  // It belongs to the browser, not to a project.
  await page.getByRole("button", { name: /Open project/ }).click();
  await page.getByRole("button", { name: "Explore demo" }).click();
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await look.selectOption("Titanium");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the product comes first and the inspector leads back to it", async ({ page }) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const panes = page.locator(".space > :visible");
    await button("Scene").tap();
    await expect(button("Login")).toBeVisible();
    await expect(panes).toHaveCount(1);
    await button("Login").tap();
    await expect(page.getByRole("heading", { name: "background-brand-primary" })).toBeVisible();
    await expect(panes).toHaveCount(1);
    await button("Back to preview").tap();
    await expect(button("Login")).toBeVisible();
    await button("Tokens").tap();
    await button("text-neutral-primary").tap();
    await button("Back to library").tap();
    await expect(button("text-neutral-primary")).toBeVisible();
    await page.getByLabel("Language").selectOption("it");
    await button("Anteprima").tap();
    await button("Proprietà").tap();
    await button("Torna all’anteprima").tap();
    await expect(button("Accedi")).toBeVisible();
  });
});

test("an error takes its own row above the activity bar", async ({ page }) => {
  await page.routeWebSocket("**/events", socket => socket.send(JSON.stringify({
    id: "test", workspace: "Store", root: "/Store", status: "ready", stale: false, registry: [],
    snapshot: { nodes: [], edges: [], incomplete: [{ source: { file: "a.css" }, reason: "missing token definition" }] },
  })));
  await page.goto("about:blank");
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("./#" + "a".repeat(64));
    if (width < 761) await page.getByRole("button", { name: "Inspector", exact: true }).click();
    const hex = page.getByLabel("HEX", { exact: true });
    await hex.fill("not a color");
    await hex.press("Enter");
    const alert = (await page.locator(".toast").boundingBox())!;
    for (const control of [page.getByRole("button", { name: "Reindex" }), page.getByText(/Activity ·/)]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      expect((await control.boundingBox())!.y).toBeGreaterThanOrEqual(alert.y + alert.height);
    }
    await page.goto("about:blank");
  }
});
