import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("https://**", route => route.abort());
  await page.goto("./");
});

test("keyboard edit, preview, audit and review retain undo and redo across reload", async ({page}) => {
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await expect(button("Command palette")).toBeVisible();
  async function command(name:string) {
    await page.keyboard.press("Control+k");
    const search = page.getByRole("combobox",{name:/Search commands/});
    await expect(search).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  }
  await command("primary.500");
  await command("Graph");
  await button("List").press("Enter");
  await expect(page.getByRole("main")).toContainText("background-brand-primary");
  await command("primary.500");
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.press("Control+a");
  await page.keyboard.type("#123456");
  await page.keyboard.press("Enter");
  await command("Preview");
  await expect(button("Login")).toHaveCSS("background-color","rgb(18, 52, 86)");
  await command("Audit");
  await expect(page.getByRole("heading",{name:"Button contrast"})).toBeVisible();
  await command("Changes");
  await button("Approve primary.500").press("Space");
  await page.reload();
  await expect(button("Reopen primary.500")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(button("Reopen primary.500")).toHaveCount(0);
  await page.reload();
  await expect(button("Redo")).toBeEnabled();
  await page.keyboard.press("Control+Shift+z");
  await expect(button("Reopen primary.500")).toBeVisible();
});

test("disconnect blocks source updates and an empty rescan clears obsolete paths", async ({page}) => {
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  const ready = {id:"test",workspace:"Store",root:"/Store",status:"ready",stale:false};
  let connections = 0;
  let disconnect: () => void;
  await page.routeWebSocket("**/events", socket => {
    connections++;
    disconnect = () => void socket.close();
    socket.send(JSON.stringify({...ready,sequence:connections,
      registry:connections === 1 ? [{kind:"token",name:"--ink",context:":root",
        source:{file:"theme.css",line:1,column:9},range:{value:"blue",revision:"1",start:15,end:19}}] : [],
      snapshot:{nodes:connections === 1 ? ["--ink"] : [],edges:[],incomplete:[]},
    }));
  });
  await page.goto("about:blank");
  await page.goto("./#" + "a".repeat(64));
  await expect(button("Edit source")).toBeEnabled();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox",{name:/Search commands/});
  await search.fill("--ink");
  await search.press("Enter");
  const selected = page.getByRole("region",{name:"Selected source"});
  await expect(selected).toContainText("theme.css");
  await button("Edit source").press("Enter");
  await page.getByLabel("--ink in theme.css").fill("red");
  disconnect!();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toContainText(/Disconnected/);
  await expect(button("Preview changes")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/Previous index is stale/)).toBeVisible();
  await button("Reconnect").press("Enter");
  await expect(page.getByText("No indexed nodes yet.")).toBeVisible();
  await expect(selected).toHaveCount(0);
  await button("Edit source").press("Enter");
  await expect(page.getByLabel("--ink in theme.css")).toHaveValue("red");
  await button("Discard draft").press("Enter");
  await expect(button("Edit source")).toHaveCount(0);
});

test.describe("touch review", () => {
  test.use({viewport:{width:320,height:680},hasTouch:true,isMobile:true,reducedMotion:"reduce"});
  test("review, reopen and undo a token without dragging", async ({page}) => {
    const button = (name:string) => page.getByRole("button",{name,exact:true});
    await button("Tokens").tap();
    await button("primary.500").tap();
    const hex = page.getByLabel("HEX",{exact:true});
    await hex.fill("#123456");
    await hex.press("Enter");
    await page.getByLabel("View",{exact:true}).selectOption("Changes");
    await expect(page.getByRole("main")).toContainText(/#ffc404 → #123456/i);
    await button("Approve primary.500").tap();
    await page.reload();
    await button("Reopen primary.500").tap();
    await expect(button("Approve primary.500")).toBeInViewport();
    await expect(page.getByRole("main")).toHaveJSProperty("scrollLeft",0);
    expect(await page.getByRole("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({path:test.info().outputPath("mobile.png")});
    await button("Undo").tap();
    await expect(page.getByText("No changes since the starting point.")).toBeVisible();
  });
});

test("400% reflow at 1280 by 720 keeps the keyboard editor usable with reduced motion", async ({page}) => {
  await page.setViewportSize({width:320,height:180});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.getByRole("button",{name:"Inspector",exact:true}).press("Enter");
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.press("Control+a");
  await expect(hex).toBeFocused();
  await expect(hex).toBeInViewport({ratio:1});
  await expect(hex).toHaveCSS("outline-style","solid");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.evaluate(() => [...document.querySelectorAll("*")].filter(el =>
    getComputedStyle(el).transitionDuration !== "0s").map(el => el.tagName))).toEqual([]);
  await page.screenshot({path:test.info().outputPath("zoom.png")});
  await page.getByRole("button",{name:"Preview",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Scene",exact:true}).press("Enter");
  const login = page.getByRole("button",{name:"Login",exact:true});
  await login.press("Shift+Tab",{timeout:3000});
  await page.keyboard.press("Tab");
  await expect(login).toBeFocused();
  await expect(login).toBeInViewport({ratio:1});
});
