import { test, expect, type Page } from "@playwright/test";

test("Orbit compares interactive themes and keeps drafts out of saved frames", async ({page}) => {
  await page.goto("./");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Orbit").click();
  const frames = page.locator(".orbitFrame");
  const cards = frames.locator(".sample");
  await expect(cards).toHaveCount(2);
  const background = (index:number) => cards.nth(index).evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await background(0)).not.toBe(await background(1));
  const actions = cards.locator(".cta");
  const original = await actions.first().evaluate(el => getComputedStyle(el).backgroundColor);
  await button("Interact").click();
  await actions.first().click();
  await expect(actions.first()).toHaveText("Done");
  await expect(actions.last()).toHaveText("View report");
  await button("Inspect").click();
  await expect(actions.first()).toHaveText("Done");
  await actions.last().click();
  await expect(page.locator(".orbitTools [role=status]")).toContainText("background-brand-primary");
  await button("Interact").click();
  await expect(actions.last()).toHaveText("View report");
  await button("Scene color").click();
  await button("Apply draft").click();
  await expect(page.locator("header").getByRole("button",{name:/^Draft primary\.500.*#028470 · Orbit frames only/})).toBeVisible();
  await expect(page.getByText("Previews rebuilt")).toBeVisible();
  for (const action of await actions.all()) await expect(action).toHaveCSS("background-color","rgb(2, 132, 112)");
  await button("Discard").click();
  await expect(actions.first()).toHaveCSS("background-color",original);
  await button("Design").click();
  const handle = frames.first().locator("[data-handle]");
  await handle.press("ArrowRight");
  await expect(frames.first()).toHaveCSS("left","32px");
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x+40,box.y+20);
  await page.mouse.down();
  await page.mouse.move(box.x+70,box.y+90);
  await page.mouse.up();
  await expect(frames.first()).toHaveCSS("top","94px");
  await button("Align row").click();
  await expect(frames.first()).toHaveCSS("top","24px");
  await expect(frames.last()).toHaveCSS("left","416px");
  await button("Zoom out").click();
  await page.getByLabel("Component state").selectOption("Done");
  await page.getByLabel("Frame viewport").selectOption("768");
  await button("Align row").click();
  await button("Apply draft").click();
  await button("Save layout").click();
  await expect(page.getByText("Layout saved")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("#028470");
  await page.reload();
  await expect(page.locator(".orbitWorld")).toHaveCSS("zoom","0.75");
  await expect(frames.last()).toHaveCSS("left","824px");
  await expect(actions.first()).toHaveText("Done");
  await expect(actions.first()).toHaveCSS("background-color",original);
  await page.getByLabel("Frame scene").selectOption("Command");
  await button("Inspect").click();
  const search = frames.first().getByRole("textbox");
  await expect(search).not.toBeEditable();
  await frames.first().getByText("New document").click();
  await expect(search).toHaveValue("");
  await button("Interact").click();
  await frames.first().getByText("New document").click();
  await expect(search).toHaveValue("New document");
});

test("Orbit pans, suspends hidden scenes and locates frames by keyboard on narrow screens", async ({page}) => {
  await page.setViewportSize({width:320,height:844});
  await page.goto("./");
  const frames = page.locator(".orbitFrame");
  await expect(frames.last()).toContainText("Suspended");
  const canvas = page.locator(".orbitCanvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(280,box.y+10);
  await page.mouse.down();
  await page.mouse.move(30,box.y+10);
  await page.mouse.up();
  await expect.poll(() => canvas.evaluate(el => el.scrollLeft)).toBe(250);
  const list = page.getByLabel("Frame list");
  await list.press("ArrowDown");
  await expect(frames.last().locator(".sample")).toHaveCount(1);
  await expect(frames.first()).toContainText("Suspended");
  await list.press("ArrowUp");
  await expect(frames.first().locator(".sample")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("Orbit keeps frames independent on touch and restores a saved arrangement at its limit", async ({browser}) => {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await page.goto("./");
  const frames = page.locator(".orbitFrame");
  await page.getByText("Remove",{exact:true}).click();
  await expect(frames).toHaveCount(1);
  await expect(page.getByText("Remove",{exact:true})).toBeDisabled();
  await page.getByLabel("Frame viewport").selectOption("1280");
  const canvas = page.locator(".orbitCanvas");
  const box = (await canvas.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  for (const [type,x] of [["touchStart",300],["touchMove",200],["touchMove",50],["touchEnd",0]] as const) {
    await session.send("Input.dispatchTouchEvent",{type,touchPoints:x ? [{x,y:box.y+150}] : []});
  }
  await expect.poll(() => canvas.evaluate(el => el.scrollLeft)).toBeGreaterThan(50);
  await page.evaluate(() => {
    const frames = Array.from({length:24},(_,i) => ({id:String(i),scene:"Sign in",width:1280,
      theme:i%2?"Dark":"Light",completed:true,x:24+i*1312,y:24}));
    localStorage.setItem("alloy:workspace:v1:orbit:1",JSON.stringify({frames,zoom:1}));
  });
  await page.reload();
  await page.evaluate(() => document.documentElement.style.fontSize="175%");
  await expect(frames).toHaveCount(24);
  await expect(page.getByText("Add frame",{exact:true})).toBeDisabled();
  await page.getByLabel("Frame list").selectOption("23");
  await expect(frames.last().locator(".sample")).toHaveCount(1);
  await expect(page.locator(".orbitPreview .sample")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.close();
});

const visit = (page:Page, name:string) => page.locator(".destinations").getByText(name,{exact:true}).click();

test("RouteCard is edited on aligned frames beside its original and keeps the inspector", async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto("./");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await visit(page,"Overview");
  await button("Edit RouteCard in Orbit").click();
  const frames = page.locator(".orbitFrame").filter({hasText:"RouteCard"});
  await expect(frames).toHaveCount(2);
  const [light,dark] = await frames.evaluateAll(all => all.map(el => el.getBoundingClientRect().top));
  expect(light).toBe(dark);
  await expect(frames.first()).toBeInViewport({ratio:.5});
  await button("Second pane").click();
  const original = page.getByRole("region",{name:"Second pane"});
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.fill("#123456");
  await hex.press("Enter");
  const action = (at:number) => frames.nth(at).getByText("Plan this route");
  for (const at of [0,1]) await expect(action(at)).toHaveCSS("background-color","rgb(18, 52, 86)");
  await expect(original.getByText("Plan this route")).toHaveCSS("background-color","rgb(255, 196, 4)");
  // Selecting a part of the product selects its role.
  await button("Inspect").click();
  await action(0).click();
  await expect(page.locator(".selected h2")).toHaveText("background-brand-primary");
  await button("Edit primary.500").click();

  // Resize with the keyboard and the pointer, then change tab.
  const divider = page.getByRole("separator",{name:"Second pane width"});
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow","55");
  const area = (await page.locator(".panes").boundingBox())!;
  const handle = (await divider.boundingBox())!;
  await page.mouse.move(handle.x+5,handle.y+300);
  await page.mouse.down();
  await page.mouse.move(area.x+area.width*.4,handle.y+300,{steps:4});
  await page.mouse.up();
  await expect(divider).toHaveAttribute("aria-valuenow","40");
  await button("Save layout").click();
  await original.getByRole("button",{name:"Changes"}).click();
  await button("Focus mode").click();
  await page.reload();
  await expect(divider).toHaveAttribute("aria-valuenow","40");
  await expect(original).toContainText("primary.500#ffc404 → #123456");
  await expect(page.locator(".inspector")).toBeHidden();
  await expect(page.locator(".library")).toBeHidden();
  await button("Focus mode").click();
  await expect(page.locator(".inspector")).toBeVisible();
  await expect(page.locator(".selected h2")).toHaveText("primary.500");
  await expect(frames).toHaveCount(2);
  await expect(page.locator(".orbitFrame[data-selected=true] .routes")).toHaveCount(1);
  await page.addScriptTag({path:"node_modules/axe-core/axe.min.js"});
  for (const look of ["Titanium","Graphite","High Contrast"]) {
    await page.getByLabel("Alloy appearance").selectOption(look);
    expect(await page.evaluate(async () => {
      const {axe} = window as unknown as {axe: typeof import("axe-core")};
      // The product and its contrast sample show the edited colors, whatever they are.
      return (await axe.run({exclude:[[".contrast"],[".sample"]]})).violations.filter(v => ["critical","serious"].includes(v.impact ?? ""))
        .map(v => v.id+" "+v.nodes.map(n => n.html.slice(0,120)).join());
    })).toEqual([]);
  }
});

test("a token keeps its draft, frame and selection through seven views", async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto("./");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await visit(page,"Overview");
  await button("Edit RouteCard in Orbit").click();
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.fill("#1d4ed8");
  await hex.press("Enter");
  const scroll = () => page.locator(".orbitCanvas").evaluate(el => el.scrollLeft);
  const left = await scroll();
  expect(left).toBeGreaterThan(0);
  const draft = button("Draft primary.500 · #ffc404 → #1d4ed8");
  await visit(page,"Overview");
  await expect(page.locator(".samples").getByText("Plan this route").first()).toHaveCSS("background-color","rgb(29, 78, 216)");
  await visit(page,"Graph");
  await expect(page.getByLabel("Start node")).toHaveValue("primary.500");
  await expect(page.getByRole("main")).toContainText("background-brand-primary");
  await visit(page,"Preview");
  await page.getByLabel("Preview scene").selectOption("RouteCard");
  await button("Second pane").click();
  const after = page.locator(".canvas .routes").getByText("Plan this route");
  await expect(after).toHaveCount(2);
  await expect(after.first()).toHaveCSS("background-color","rgb(29, 78, 216)");
  await expect(after.last()).toHaveCSS("background-color","rgb(255, 196, 4)");
  await button("Second pane").click();
  for (const view of ["Audit","Components","Changes"]) {
    await visit(page,view);
    await expect(button("Selection · primary.500")).toBeVisible();
    await expect(draft).toBeVisible();
  }
  await expect(page.getByRole("main")).toContainText("#ffc404 → #1d4ed8");
  await button("Selection · primary.500").click();
  await expect(hex).toHaveValue("#1D4ED8");
  expect(await scroll()).toBe(left);
  await expect(page.locator(".orbitFrame[data-selected=true] .routes")).toHaveCount(1);
});

test("a session saved when Orbit was a separate view opens with its layout", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("alloy:workspace:v1:page",'"Orbit"');
    localStorage.setItem("alloy:workspace:v1:panel",'"library"');
    localStorage.setItem("alloy:workspace:v1:selection",'"primary.700"');
    localStorage.setItem("alloy:workspace:v1:orbit:1",JSON.stringify({zoom:.75,pan:[30,20],
      frames:[{id:"mine",x:40,y:32,width:768,scene:"Marketing",theme:"Dark",completed:true}]}));
  });
  await page.reload();
  const frame = page.locator(".orbitFrame");
  await expect(frame).toHaveCount(1);
  await expect(frame).toContainText("1 · Marketing · Dark · 768px · Done");
  await expect(page.locator(".orbitWorld")).toHaveCSS("zoom","0.75");
  expect(await page.locator(".orbitCanvas").evaluate(el => [el.scrollLeft,el.scrollTop])).toEqual([30,20]);
  await page.getByRole("button",{name:"Inspector",exact:true}).click();
  await expect(page.locator(".selected h2")).toHaveText("primary.700");
});

test("frames, trial colors and the second pane stay in their branch", async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto("./");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Add frame").click();
  await button("Second pane").click();
  await button("Scene color").click();
  await button("Apply draft").click();
  await button("Create branch").click();
  await page.getByLabel("Branch name").fill("second");
  await page.getByRole("dialog").getByRole("button",{name:"Create branch"}).click();
  await expect(page.locator(".orbitFrame")).toHaveCount(2);
  await expect(page.locator(".second")).toHaveCount(0);
  await expect(page.locator("header .draft")).toHaveCount(0);
  await expect(page.locator(".orbitFrame .cta").first()).toHaveCSS("background-color","rgb(255, 196, 4)");
});

for (const language of ["en","it"]) test.describe("phone in "+language, () => {
  test.use({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  test("one pane at a time returns to the same frame", async ({page}) => {
    await page.goto("./");
    if (language==="it") await page.getByLabel("Language").selectOption("it");
    const t = (en:string, it:string) => language==="it" ? it : en;
    const button = (en:string, it:string) => page.getByRole("button",{name:t(en,it),exact:true});
    const view = page.getByLabel(t("View","Vista"),{exact:true});
    await view.selectOption("Overview");
    await button("Edit RouteCard in Orbit","Modifica RouteCard in Orbit").tap();
    const frame = page.locator(".orbitFrame[data-selected=true]");
    const canvas = page.locator(".orbitCanvas");
    await expect(frame).toContainText(t("RouteCard · Light · 360px","RouteCard · Chiaro · 360px"));
    await expect(frame).toBeInViewport();
    const place = await canvas.evaluate(el => el.scrollLeft);
    await button("Inspect","Esamina").tap();
    await frame.getByText(t("Plan this route","Pianifica il percorso")).tap();
    await expect(page.locator(".space > :visible")).toHaveCount(1);
    await button("Edit primary.500","Modifica primary.500").tap();
    const hex = page.getByLabel("HEX",{exact:true});
    await hex.fill("#123456");
    await hex.press("Enter");
    await button("Back to preview","Torna all’anteprima").tap();
    expect(await canvas.evaluate(el => el.scrollLeft)).toBe(place);
    await expect(frame.getByText(t("Plan this route","Pianifica il percorso"))).toHaveCSS("background-color","rgb(18, 52, 86)");
    await button("Second pane","Secondo riquadro").tap();
    await expect(canvas).toBeHidden();
    await expect(page.locator(".second .routes")).toBeVisible();
    await page.locator(".second").getByText(t("Back to preview","Torna all’anteprima")).tap();
    await expect(page.locator(".second")).toBeHidden();
    await expect(frame).toBeInViewport();
    for (const name of ["Graph","Studio"]) await view.selectOption(name);
    await expect(frame).toBeInViewport();
    expect(await canvas.evaluate(el => el.scrollLeft)).toBe(place);
    await button("Save layout","Salva disposizione").tap();
    await expect(page.getByText(t("Layout saved","Disposizione salvata"))).toBeInViewport({ratio:1});
    await page.reload();
    await expect(frame).toContainText("RouteCard");
    await expect(frame).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
