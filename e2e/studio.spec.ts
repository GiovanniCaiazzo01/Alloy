import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.route("https://**", (route) => route.abort());
  await page.goto("./");
  await page.getByRole("button", { name: "Scene", exact: true }).click();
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
test("inspect a two-brand resolver document by context before importing", async ({ page }) => {
  await page.getByLabel("Import", { exact: true }).click();
  await page.getByLabel("JSON file").setInputFiles("examples/brands/tokens.json");
  await expect(page.getByText("Resolver documents can be inspected but not imported.")).toBeVisible();
  await expect(page.getByText("Apply import")).toBeDisabled();
  await page.getByText("Inspect resolved tokens").click();
  const axis = (name: string) => page.getByRole("dialog").getByRole("combobox", { name });
  const row = (path: string) => page.getByRole("listitem").filter({ has: page.getByText(path, { exact: true }) });

  await expect(row("action")).toContainText('"components":[0,0,1]');
  await axis("brand").selectOption("sun");
  await expect(row("action")).toContainText('"components":[1,0.5,0]');
  await expect(row("accent")).toContainText('"owner":"sun team"');
  await axis("mode").selectOption("dark");
  await expect(row("action")).toContainText('"components":[0.1,0.1,0.2]');
  await expect(row("accent")).toContainText('"owner":"dark mode"');

  await axis("density").selectOption("compact");
  await expect(row("space.gap")).toContainText('"{space.unit}"→ {"value":2,"unit":"px"}');
  await expect(row("space.gap")).toContainText("Type inherited from a group");
  await axis("contrast").selectOption("high");
  await expect(row("outline")).toContainText('"style":"double","color":{"colorSpace":"srgb","components":[0.1,0.1,0.2]}');
  await axis("motion").selectOption("reduce");
  await expect(row("fade")).toContainText('"value":0');
  await expect(row("target")).toHaveCount(0);
  await axis("platform").selectOption("touch");
  await expect(row("target")).toContainText('"value":44');
  await axis("platform").selectOption("");
  await expect(row("target")).toHaveCount(0);

  await expect(page.getByText("5 with problems")).toBeVisible();
  await expect(row("draft.entry")).toContainText("cycle: draft.entry -> draft.loop -> draft.back -> draft.loop (line 32)");
  await expect(row("draft.lost")).toContainText("missing value: draft.lost -> palette.moon (line 34)");
  await expect(row("draft.sizes.ratio")).toContainText("expected dimension, found number (line 37)");

  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  const issues = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
    return (await axe.run("dialog")).violations.map(v => v.id + " " + v.nodes[0].html);
  });
  expect(issues).toEqual([]);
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
test("picker drag is undoable and compiled Tailwind matches preview", async ({
  page,
}) => {
  const picker = page.locator(".react-colorful__saturation");
  const bounds = await picker.boundingBox();
  if (!bounds) throw Error("Picker is missing");
  await page.mouse.move(bounds.x + 20, bounds.y + 20);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 50, bounds.y + 55, { steps: 5 });
  await page.mouse.up();
  const login = page.getByRole("button", { name: "Login", exact: true });
  const expected = await login.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  expect(expected).not.toBe("rgb(255, 196, 4)");
  await page.getByLabel("Export", { exact: true }).click();
  const raw = await page.getByLabel("Export output").inputValue();
  const { compile } = await import("tailwindcss");
  const compiler = await compile(
    raw.replace(/^@import.*$/gm, "") + "@tailwind utilities;",
  );
  const css = compiler.build(["bg-background-brand-primary"]);
  const actual = await page.evaluate((css) => {
    const f = document.createElement("iframe");
    document.body.append(f);
    const doc = f.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = css;
    doc.head.append(style);
    const target = doc.createElement("button");
    target.className = "bg-background-brand-primary";
    doc.body.append(target);
    const result = getComputedStyle(target).backgroundColor;
    f.remove();
    return result;
  }, css);
  expect(actual).toBe(expected);
  await page.keyboard.press("Escape");
  await page.getByLabel("Undo").click();
  await expect(login).toHaveCSS("background-color", "rgb(255, 196, 4)");
});

test("Alloy JSON replacement restores the token graph and live aliases", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const exportGraph = async () => {
    await button("Export").click();
    await button("Alloy JSON").click();
    const json = await page.getByLabel("Export output").inputValue();
    await page.keyboard.press("Escape");
    return json;
  };
  const hex = page.getByLabel("HEX", { exact: true });
  await hex.fill("#abcdef");
  await hex.press("Enter");
  const saved = await exportGraph();
  await button("Manrope System").click();
  await page.getByText("Ocean Depths").click();
  expect(JSON.parse(await exportGraph())).not.toEqual(JSON.parse(saved));

  await button("Import").click();
  await page.getByLabel("Token JSON").fill(saved);
  await button("Replace").click();
  await button("Apply import").click();
  expect(JSON.parse(await exportGraph())).toEqual(JSON.parse(saved));

  await expect(hex).toHaveValue("#ABCDEF");
  await hex.fill("#123456");
  await hex.press("Enter");
  await expect(button("Login")).toHaveCSS("background-color", "rgb(18, 52, 86)");
});

test("recover an incompatible session from an exact backup", async ({ page }) => {
  await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
  const raw = await page.evaluate(() => {
    const key = "alloy:studio:v1";
    const snapshot = JSON.parse(localStorage.getItem(key)!);
    snapshot.theme.primitives.primary[500] = "#113355";
    snapshot.origin.breakpoints.sm = "broken";
    const data = JSON.stringify(snapshot, null, 2);
    localStorage.setItem(key, data);
    return data;
  });
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Recover session" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("alloy:studio:v1"))).toBe(raw);
  expect(await page.evaluate(() => localStorage.getItem("alloy:studio:v1:backup"))).toBe(raw);
  const backup = page.getByLabel("Session JSON");
  await expect(backup).toHaveValue(raw);
  await backup.fill(raw.replace('"broken"', '"440px"'));
  await page.getByText("Restore session").click();
  await page.reload();
  await expect(page.getByLabel("HEX", { exact: true })).toHaveValue("#113355");
  await page.getByTitle("Rename or reset document").click();
  await page.getByText("Recover session").click();
  await expect(backup).toHaveValue(raw);
});

test("preview, cancel and apply a palette with manual bulk edits as one action", async ({ page }) => {
  await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const session = () => page.evaluate(() => JSON.parse(localStorage.getItem("alloy:studio:v1")!));
  const original = await session();
  await button("Edit palette").click();
  await page.getByLabel("Hue shift").press("ArrowRight");
  await button("Generate shades").click();
  const shade = page.getByLabel("Shade 100", { exact: true });
  expect(await shade.inputValue()).not.toBe(original.theme.primitives.primary[100]);
  expect(await session()).toEqual(original);
  await page.keyboard.press("Escape");
  await button("Edit palette").click();
  await expect(shade).toHaveValue(original.theme.primitives.primary[100]);
  await button("Generate shades").click();
  await page.getByLabel("Shade 500").fill("#123456");
  await shade.fill("#invalid");
  await button("Apply palette").click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await session()).toEqual(original);
  await shade.fill("#abcdef");
  await button("Apply palette").click();
  await expect(button("Login")).toHaveCSS("background-color", "rgb(18, 52, 86)");
  expect((await session()).theme.primitives.primary[100]).toBe("#abcdef");
  await button("Undo").click();
  expect(await session()).toEqual(original);
});

test("move the anchor, explain a contrast lock and repeat a P3 scale after reload", async ({ page }) => {
  await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const choice = (name: string) => page.getByRole("combobox", { name, exact: true });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("alloy:studio:v1")!).theme.primitives.primary);
  const original = await saved();
  expect(Object.keys(original)).toHaveLength(9);
  const source = "color(display-p3 1 0 0 / 0.5)";

  async function generate() {
    await button("Edit palette").click();
    await choice("Anchor step").selectOption("600");
    await expect(field("Source color")).toHaveValue(original[500]);
    await field("Source color").fill(source);
    await page.getByLabel("Light end lightness").fill("0.98");
    await page.getByLabel("Dark end lightness").fill("0.2");
    await page.getByLabel("Hue shift").fill("12");
    await page.getByLabel("End chroma").fill("0.1");
    await choice("Contrast lock").selectOption("600");
    await choice("Minimum contrast").selectOption("7");
    await button("Generate shades").click();
    await expect(page.getByRole("alert")).toContainText("Step 600 is the anchor and cannot change");
    await expect(field("Shade 600")).toHaveValue(original[600]);
    await field("Lock background").fill("#000000");
    await choice("Contrast lock").selectOption("400");
    await choice("Minimum contrast").selectOption("3");
    await button("Generate shades").click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(/^400 \/ #000000: 3\.\d+:1$/)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Clipped to sRGB" })).toContainText("600");
    await expect(field("Source color")).toHaveValue(source);
    await expect(field("Shade 600")).toHaveValue("#ff000080");
    await button("Apply palette").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  async function exported() {
    await button("Export").click();
    const css = await field("Export output").inputValue();
    await page.keyboard.press("Escape");
    return [...css.matchAll(/--color-primary-(\d+): (#\w+)/g)].map(([, step, hex]) => [step, hex]);
  }

  await generate();
  const first = await exported();
  expect(first.map(([step]) => +step).sort((a, b) => a - b))
    .toEqual([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]);
  expect(first.every(([, hex]) => hex.length === 9 && hex.endsWith("80"))).toBe(true);
  await page.reload();
  expect(await exported()).toEqual(first);
  await button("Undo").click();
  expect(await saved()).toEqual(original);
  await page.reload();
  await generate();
  expect(await exported()).toEqual(first);
});

test("reopen a saved scale from its source color, repeat it and drop it after a manual edit", async ({ page }) => {
  await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const choice = (name: string) => page.getByRole("combobox", { name, exact: true });
  const theme = () => page.evaluate(() => JSON.parse(localStorage.getItem("alloy:studio:v1")!).theme);
  const close = () => page.keyboard.press("Escape");
  const color = "color(display-p3 1 0 0 / 0.5)";
  const original = await theme();
  expect(original).not.toHaveProperty("scaleSources");

  await button("Edit palette").click();
  await choice("Anchor step").selectOption("600");
  await field("Source color").fill(color);
  await page.getByLabel("Light end lightness").fill("0.98");
  await page.getByLabel("Dark end lightness").fill("0.2");
  await page.getByLabel("Hue shift").fill("12");
  await page.getByLabel("End chroma").fill("0.1");
  await choice("Contrast lock").selectOption("400");
  await field("Lock background").fill("#000000");
  await choice("Minimum contrast").selectOption("3");
  await button("Generate shades").click();
  // Settings changed after generating did not make these shades.
  await page.getByLabel("Hue shift").fill("90");
  await button("Apply palette").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const saved = await theme();
  expect(saved.scaleSources).toEqual({ primary: {
    color, anchor: 600, light: 0.98, dark: 0.2, hue: 12, chroma: 0.1,
    lock: { step: 400, background: "#000000", minimum: 3 },
  } });
  async function exported() {
    await button("Export").click();
    const css = await field("Export output").inputValue();
    await close();
    return [...css.matchAll(/--color-primary-(\d+): (#\w+)/g)].map(([, step, hex]) => [step, hex]);
  }
  const first = await exported();
  expect(first).toHaveLength(11);

  await page.reload();
  await button("Edit palette").click();
  await expect(field("Source color")).toHaveValue(color);
  await expect(choice("Anchor step")).toHaveValue("600");
  await expect(page.getByLabel("Light end lightness")).toHaveValue("0.98");
  await expect(page.getByLabel("Dark end lightness")).toHaveValue("0.2");
  await expect(page.getByLabel("Hue shift")).toHaveValue("12");
  await expect(page.getByLabel("End chroma")).toHaveValue("0.1");
  await expect(choice("Contrast lock")).toHaveValue("400");
  await expect(field("Lock background")).toHaveValue("#000000");
  await expect(choice("Minimum contrast")).toHaveValue("3");
  // Spoil every shade, so that only generating can bring the eleven values back.
  for (const [step] of first) if (step !== "600") await field("Shade " + step).fill("#000000");
  await button("Generate shades").click();
  await button("Apply palette").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await exported()).toEqual(first);
  expect(await theme()).toEqual(saved);

  // The source follows its shades through history, also after a reload.
  await button("Undo").click();
  await expect.poll(theme).toEqual(original);
  await page.reload();
  await button("Redo").click();
  await expect.poll(theme).toEqual(saved);

  // Changing one shade in the inspector drops the source. Undo restores both.
  await field("HEX").fill("#123456");
  await field("HEX").press("Enter");
  await expect.poll(async () => (await theme()).scaleSources).toBeUndefined();
  await button("Undo").click();
  await expect.poll(theme).toEqual(saved);

  // Typing the anchor shade makes it the source color, and it no longer explains the others.
  await button("Edit palette").click();
  await field("Shade 600").fill("#336699");
  await expect(field("Source color")).toHaveValue("#336699");
  await button("Apply palette").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await theme()).scaleSources).toBeUndefined();
  await button("Edit palette").click();
  await choice("Anchor step").selectOption("600");
  await field("Source color").fill("#336699");
  await button("Generate shades").click();
  await button("Apply palette").click();
  await expect.poll(async () => (await theme()).scaleSources?.primary.color).toBe("#336699");

  await button("Delete selection").click();
  await button("Confirm removal").click();
  await expect.poll(async () => (await theme()).primitives.primary).toBeUndefined();
  expect(await theme()).not.toHaveProperty("scaleSources");
});

test("generated notes explain a reversed end and clear after a manual edit", async ({ page }) => {
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const generate = page.getByRole("button", { name: "Generate shades", exact: true });
  const reversed = page.getByText(/^Steps 900 to 950 get lighter instead of darker/);
  const clipped = page.getByText(/^Clipped to sRGB/);
  await page.getByRole("button", { name: "Edit palette", exact: true }).click();
  await page.getByRole("combobox", { name: "Anchor step", exact: true }).selectOption("900");
  await field("Source color").fill("#111111");
  await generate.click();
  await expect(reversed).toBeVisible();
  await page.getByLabel("Dark end lightness").fill("0.17");
  await generate.click();
  await expect(reversed).toHaveCount(0);
  await expect(clipped).toBeVisible();
  await field("Shade 50").fill("#ffffff");
  await expect(clipped).toHaveCount(0);
  await field("Source color").fill("oklch(62.5% 40% 30)");
  await generate.click();
  await expect(page.getByRole("alert")).toContainText("Unsupported source color. Use hex,");
});

test("keyboard increments and breakpoint sizes reach the scene and export", async ({ page }) => {
  const title = page.getByRole("button", { name: "Welcome back" });
  await title.click();
  const weight = page.getByLabel("weight", { exact: true });
  await weight.press("ArrowUp");
  await expect(weight).toHaveValue("501");
  await page.getByText("Responsive sizes").click();
  const size = page.getByLabel("Size at md", { exact: true });
  await size.fill("35px");
  await size.press("Enter");
  await expect(title.locator("..")).toHaveCSS("font-size", "35px");
  await page.getByLabel("Mobile width").click();
  await expect(title.locator("..")).not.toHaveCSS("font-size", "35px");
  await page.reload();
  await expect(size).toHaveValue("35px");
  await page.getByLabel("Export", {exact: true}).click();
  await expect(page.getByLabel("Export output")).toHaveValue(/@media \(min-width: 46.5rem\)[^@]+--text-title-large: 35px/);
  await page.getByRole("button", { name: "Tailwind v3", exact: true }).click();
  await expect(page.getByLabel("Export output")).toHaveValue(/"@media \(min-width: 46.5rem\)"[^@]+"--text-title-large": "35px"/);
  await expect(page.getByRole("link", { name: "Download" })).toHaveAttribute("download", "alloy.tailwind.js");
});

test("existing v1 session keeps its distinct origin, aliases and theme through export", async ({ page }) => {
  await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
  const snapshot = await page.evaluate(() => {
    const key = "alloy:studio:v1";
    const data = JSON.parse(localStorage.getItem(key)!);
    data.theme.name = "Équipe • 東京";
    data.theme.primitives.primary[500] = "#335577";
    data.theme.semantics.push({
      type: "color", name: "background-international-checkout-confirmation-primary-active",
      value: "primary.500",
    });
    localStorage.setItem(key, JSON.stringify(data));
    return data;
  });
  await page.reload();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const hex = page.getByLabel("HEX", { exact: true });
  await expect(hex).toHaveValue("#335577");
  await hex.fill("#012345");
  await hex.press("Enter");
  await button("Undo").click();
  await expect(hex).toHaveValue("#335577");
  await button("Redo").click();
  await page.reload();
  snapshot.theme.primitives.primary[500] = "#012345";
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("alloy:studio:v1")!))).toEqual(snapshot);
  await button("Export").click();
  await button("Alloy JSON").click();
  expect(JSON.parse(await page.getByLabel("Export output").inputValue())).toEqual({
    format: "alloy/1", theme: snapshot.theme,
  });
});

test("drag preview follows linked roles without saving, Escape cancels it", async ({ page }) => {
  const login = page.getByRole("button", { name: "Login", exact: true });
  const box = (await page.locator(".react-colorful__saturation").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 80, { steps: 4 });
  await expect(login).not.toHaveCSS("background-color", "rgb(255, 196, 4)");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("alloy:studio:v1")!).theme.primitives.primary[500])).toBe("#ffc404");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(login).toHaveCSS("background-color", "rgb(255, 196, 4)");
  await expect(page.getByLabel("Undo", { exact: true })).toBeDisabled();
});

test.describe("phone session recovery", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("download the untouched session before starting over", async ({ page }) => {
    const raw = '{"theme":{"name":"Équipe • 東京"},\n"origin":';
    await page.waitForFunction(() => localStorage.getItem("alloy:studio:v1") !== null);
    await page.evaluate(data => localStorage.setItem("alloy:studio:v1", data), raw);
    await page.reload();
    const link = page.getByRole("link", { name: "Download original" });
    await expect(link).toBeVisible();
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const download = page.waitForEvent("download");
    await link.tap();
    const file = await download;
    expect(file.suggestedFilename()).toBe("alloy-session.json");
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(await file.path(), "utf8")).toBe(raw);
    await page.getByRole("button", { name: "Keep backup and save current theme" }).tap();
    await page.reload();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("alloy:studio:v1:backup"))).toBe(raw);
  });
});
