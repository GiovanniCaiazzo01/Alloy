import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { test, expect, type Page, type TestInfo } from "@playwright/test";

async function open(page: Page) {
  await page.goto("./");
  await page.getByRole("button",{name:"Orbit", exact:true}).click();
  await page.getByRole("button",{name:"Interact", exact:true}).click();
  const frames = page.locator(".orbitFrame");
  await expect(frames.locator(".sample")).toHaveCount(2);
  return frames;
}

/** Run an exported scenario in a fresh browser session. */
async function runScenario(script:string, info:TestInfo, baseURL?:string) {
  await writeFile(info.outputPath("orbit.spec.ts"),script);
  const config = info.outputPath("playwright.config.mjs");
  const use = {baseURL, launchOptions:info.project.use.launchOptions};
  await writeFile(config, "export default "+JSON.stringify({use,workers:1,testDir:".",outputDir:"results"}));
  return promisify(execFile)(process.execPath,[
    "node_modules/@playwright/test/cli.js","test","--config",config,"--reporter=list",
  ]).catch(error => {throw Error(error.stdout+error.stderr);});
}

test("only opted-in dashboards follow menu, focus, fixture, scroll and theme", async ({ page }) => {
  const frames = await open(page);
  const menu = frames.getByRole("button",{name:"Reports"});
  const sync = page.getByLabel("Sync selected");
  await expect(sync).not.toBeChecked({timeout:1500});
  await menu.first().click();
  await expect(menu.last()).toHaveAttribute("aria-expanded","false");
  await menu.first().click();
  const include = page.getByLabel("Include frame");
  await include.check();
  await page.getByLabel("Frame list").selectOption("1");
  await include.check();
  await sync.check();
  await menu.first().focus();
  await expect(menu.last()).toHaveAttribute("data-focused","true");
  await menu.first().click();
  await expect(menu.last()).toHaveAttribute("aria-expanded","true");
  await frames.first().getByText("Expenses",{exact:true}).click();
  await expect(frames.last().getByRole("heading",{name:"Expenses"})).toBeVisible();
  const rows = frames.getByRole("region",{name:"Report entries"});
  await rows.first().evaluate(el => el.scrollTop=100);
  await expect.poll(() => rows.last().evaluate(el => el.scrollTop)).toBe(100);
  await page.getByLabel("Frame theme").selectOption("Current");
  await expect(frames.locator(":scope > button")).toHaveText([/Current/,/Current/]);
  await page.getByLabel("Report fixture").first().selectOption("Empty");
  await expect(frames.last()).toContainText("No entries");
  await include.uncheck();
  await page.getByLabel("Report fixture").first().selectOption("Loading");
  await expect(frames.last()).toContainText("No entries");
});

test("record a dashboard and replay deterministic states at two widths", async ({page, baseURL}, info) => {
  await page.setViewportSize({width:1500,height:1050});
  const frames = await open(page);
  const include = page.getByLabel("Include frame");
  const list = page.getByLabel("Frame list");
  await include.check();
  await list.selectOption("1");
  await page.getByLabel("Frame viewport").selectOption("768");
  await include.check();
  await list.selectOption("0");
  await page.getByText("Record scenario",{exact:true}).click({timeout:2000});
  const source = frames.first();
  await source.getByRole("button",{name:"Reports"}).click();
  await source.getByText("Expenses",{exact:true}).click();
  await page.getByLabel("Frame theme").selectOption("Dark");
  const fixture = source.getByLabel("Report fixture");
  for (const value of ["Loading","Empty","Error","Success"]) await fixture.selectOption(value);
  await source.getByLabel("Report entries").focus();
  await source.getByLabel("Report entries").evaluate(el => el.scrollTop=125);
  await expect(page.getByRole("status").filter({hasText:"scroll 125"})).toBeVisible();
  await page.getByText("Stop recording").click();
  const download = page.waitForEvent("download");
  await page.getByText("Export Playwright").click({timeout:2000});
  const file = await download;
  expect(file.suggestedFilename()).toBe("orbit.spec.ts");
  const script = await readFile(await file.path(),"utf8");
  const {stdout} = await runScenario(script,info,baseURL);
  expect(stdout).toContain("2 passed");
  for (const token of ["Reports","Expenses","Dark","360","768","Loading","Empty","Error","Success","125"]) expect(script).toContain(token);
  await page.getByLabel("Frame theme").selectOption("Light");
  await fixture.selectOption("Error");
  await page.getByText("Replay",{exact:true}).click();
  for (const text of ["Loading entries…","No entries","Could not load entries","Entry 1 · $40"]) {
    await expect(frames.filter({hasText:text})).toHaveCount(2);
  }
  await expect(page.getByText("Replay complete",{exact:true})).toBeVisible();
  await expect(frames.locator(":scope > button")).toHaveText([/Dark · 360px/,/Dark · 768px/]);
  for (const frame of await frames.all()) {
    await expect(frame.getByLabel("Report entries")).toHaveAttribute("data-focused","true");
    expect(await frame.getByLabel("Report entries").evaluate(el => el.scrollTop)).toBe(125);
  }
});

test("credentials, arbitrary inputs and side effects stay outside the recording", async ({page}) => {
  const frames = await open(page);
  await page.getByLabel("Include frame").check();
  await page.getByLabel("Sync selected").check();
  await page.getByText("Record scenario").click();
  await frames.first().locator(".cta").click();
  await page.getByLabel("Frame list").selectOption("1");
  const scene = page.getByLabel("Frame scene");
  await scene.selectOption("Sign in");
  await expect(page.getByLabel("Include frame")).toBeDisabled();
  await frames.last().locator("input[type=email]").fill("private@example.invalid");
  await frames.last().locator("input[type=password]").fill("disposable-secret");
  await frames.last().locator(".cta").click();
  await scene.selectOption("Command");
  await frames.last().getByRole("textbox").fill("Delete workspace");
  await frames.last().locator(".cta").click();
  await page.getByText("Stop recording").click();
  await expect(page.getByText("1 step",{exact:true})).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByText("Export Playwright").click();
  const script = await readFile(await (await download).path(),"utf8");
  expect(script).not.toMatch(/private|secret|password|email|delete|submit|login|command|\.cta|\.fill|\.press|request\./i);
  await page.getByText("Replay",{exact:true}).click();
  await expect(page.getByText("Replay complete")).toBeVisible();
  await expect(frames.first().locator(".cta")).toHaveText("Done");
  await expect(frames.last().getByRole("textbox")).toHaveValue("Delete workspace");
});

test("offscreen dashboards receive replay while saved layouts omit synchronization and steps", async ({page}) => {
  const frames = await open(page);
  await page.setViewportSize({width:320,height:900});
  await page.evaluate(() => document.documentElement.style.fontSize="200%");
  const entries = frames.first().getByLabel("Report entries");
  expect(await entries.evaluate(el => {
    const css = getComputedStyle(el);
    return parseFloat(css.lineHeight) / parseFloat(css.fontSize);
  })).toBeGreaterThanOrEqual(1.2);
  await page.getByLabel("Include frame").check();
  const list = page.getByLabel("Frame list");
  await list.selectOption("1");
  await page.getByLabel("Include frame").check();
  await list.selectOption("0");
  await expect(frames.last()).toContainText("Suspended");
  await page.getByText("Record scenario").click();
  await frames.first().getByLabel("Report fixture").selectOption("Error");
  await page.getByText("Stop recording").click();
  await page.getByText("Replay",{exact:true}).click();
  await expect(page.getByText("Replay complete · Not compared offscreen: 1")).toBeVisible();
  await list.selectOption("1");
  await expect(frames.last()).toContainText("Could not load entries");
  await page.getByLabel("Sync selected").check();
  await page.getByText("Save layout").click();
  await page.reload();
  await page.getByText("Interact",{exact:true}).click();
  await expect(page.getByLabel("Sync selected")).not.toBeChecked();
  await expect(page.getByText("Replay",{exact:true})).toBeDisabled();
  await expect(page.getByLabel("Include frame")).not.toBeChecked();
});

test("replay and the exported scenario name the first step that diverges", async ({page, baseURL}, info) => {
  test.setTimeout(60_000);
  const frames = await open(page);
  await page.getByText("Record scenario",{exact:true}).click();
  const source = frames.first();
  await source.getByLabel("Report entries").evaluate(el => el.scrollTop=125);
  await expect(page.getByRole("status").filter({hasText:"scroll 125"})).toBeVisible();
  await source.getByLabel("Report fixture").selectOption("Empty");
  await page.getByText("Stop recording").click();
  const download = page.waitForEvent("download");
  await page.getByText("Export Playwright").click();
  const script = await readFile(await (await download).path(),"utf8");
  const [, step] = script.match(/"(Step \d+ · scroll 125)"/)!;

  // A layout without overflow cannot scroll as recorded.
  const content = "[aria-label='Report entries'] { height: auto !important }";
  await page.addStyleTag({content});
  await page.getByText("Replay",{exact:true}).click();
  await expect(page.getByRole("status").filter({hasText:step+" diverged in frame 1. Found: 0. Later steps did not run."})).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(source).toContainText("Entry 1 · $120");

  const start = 'await page.goto("./");';
  await expect(runScenario(script.replace(start,start+`await page.addStyleTag(${JSON.stringify({content})});`),info,baseURL))
    .rejects.toThrow(new RegExp("Orbit dashboard at 360px › "+step));
  const post = 'await page.evaluate(() => fetch("/orders", { method: "POST" }).catch(() => {}));';
  await expect(runScenario(script.replace(start,start+post),info,baseURL)).rejects.toThrow(/POST http.*\/orders/);
});

test("stopping a replay leaves every later step undone", async ({page}) => {
  const frames = await open(page);
  await page.getByText("Record scenario",{exact:true}).click();
  const fixture = frames.first().getByLabel("Report fixture");
  for (const value of ["Loading","Empty","Error"]) await fixture.selectOption(value);
  await page.getByText("Stop recording").click();
  await page.getByText("Replay",{exact:true}).click();
  await expect(frames.first()).toContainText("Loading entries…");
  await page.getByText("Stop replay").click();
  await expect(page.getByText("Replay stopped",{exact:true})).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(frames.first()).toContainText("Loading entries…");
});
