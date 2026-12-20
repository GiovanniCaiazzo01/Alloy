import { test, expect } from "@playwright/test";
import type { StudioEvent } from "../src/studioProtocol";

const source = {file:"ui #1.css", line:2, column:3};
const edges = [
  ["--base","--alias"], ["--alias","Button"], ["--alias","Banner"],
  ["--alias","--loop"], ["--loop","--alias"], ["Banner","Checkout"],
].map(([from,to],i) => ({
  from,to,type:to.startsWith("--") ? "alias" : "uses", evidence:"confirmed",
  source:{...source,line:i+3}, additionalSources:i === 2 ? [{...source,line:28}] : [],
}));
const event: StudioEvent = {
  id:"local",workspace:"Store",root:"/work/Store",status:"ready",stale:false,
  registry:[{name:"--base",kind:"token",source}],
  snapshot:{
    nodes:[...new Set(edges.flatMap(e => [e.from,e.to]))], edges,
    incomplete:[{node:"Checkout",source:{file:"Checkout.tsx",line:13,column:4},reason:"unresolved component"}],
  },
};

for (const width of [390,1440]) {
  test("map and list preserve paths, filters and evidence at " + width, async ({page}) => {
    await page.setViewportSize({width,height:900});
    await page.route("https://**", route => route.abort());
    await page.routeWebSocket("**/events", socket => socket.send(JSON.stringify(event)));
    await page.goto("./#" + "a".repeat(64));
    await expect(page.getByText(/nodes indexed/)).toBeVisible();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("combobox",{name:/Search commands/});
    await search.fill("--base");
    await search.press("Enter");
    const explorer = page.getByRole("region",{name:"Impact explorer"});
    const evidence = explorer.getByRole("region",{name:"Path evidence"});
    const button = (name:string) => explorer.getByRole("button",{name,exact:true});
    async function checkPaths(expected: string[]) {
      const paths = explorer.locator("ol button");
      await expect(paths).toHaveCount(expected.length);
      for (const [i,name] of expected.entries()) await expect(paths.nth(i)).toHaveAccessibleName(name);
    }
    const expected = ["--base alias → --alias uses → Button",
      "--base alias → --alias uses → Banner uses → Checkout",
      "--base alias → --alias alias → --loop alias → --alias"];
    const detailed = expected.map(path => path.replace(/→ (\S+)/g,"→ $1 confirmed"));
    await expect(button(expected[0])).toBeVisible();
    await checkPaths(expected);
    await page.addScriptTag({path:"node_modules/axe-core/axe.min.js"});
    const violations = await explorer.evaluate(async el => {
      const {axe} = window as unknown as {axe: typeof import("axe-core")};
      const scan = await axe.run(el);
      return scan.violations.filter(v => ["critical","serious"].includes(v.impact ?? "")).map(v => [v.id,v.nodes.map(n => [n.html,n.failureSummary])]);
    });
    expect(violations).toEqual([]);
    await button("Zoom out").click();
    await expect(explorer.locator(".impactEdge").first()).toHaveText("→");
    await button("Zoom in").click();
    await button("Zoom in").click();
    await expect(explorer.locator(".impactNode small").first()).toHaveText("confirmed");
    await checkPaths(detailed);
    await button(detailed[1]).click();
    await expect(evidence).toContainText("unresolved component");
    await expect(evidence).toContainText("Checkout.tsx:13:4");
    await expect(evidence.locator('a[href="vscode://file/work/Store/ui%20%231.css:28:3"]')).toHaveCount(1);
    const before = await evidence.innerText();
    if (width === 390) {
      const map = explorer.locator(".impactMap");
      await map.evaluate(el => {el.scrollLeft=0; el.scrollIntoView({block:"center"});});
      const box = (await map.boundingBox())!;
      await page.mouse.move(box.x+240,box.y+55);
      await page.mouse.down();
      await page.mouse.move(box.x+125,box.y+55,{steps:5});
      await page.mouse.up();
      expect(await map.evaluate(el => el.scrollLeft)).toBe(115);
    }
    await button("List").press("Enter");
    await checkPaths(detailed);
    await expect(button(detailed[1])).toHaveAttribute("aria-pressed","true");
    expect(await evidence.innerText()).toBe(before);
    await button(detailed[2]).press("Space");
    await expect(evidence).toContainText("Cycle stops at --alias");
    await explorer.getByRole("button",{name:/View evidence/}).press("Enter");
    await expect(evidence.getByRole("link").first()).toBeInViewport();
    await button("Map").press("Enter");
    if (width === 390) expect(await explorer.locator(".impactMap").evaluate(el => el.scrollLeft)).toBe(115);
    await expect(button(detailed[2])).toHaveAttribute("aria-pressed","true");
    await expect(explorer).toContainText("125%");
    await expect(evidence).toContainText("Cycle stops at --alias");
    await button("Reset view").click();
    await page.screenshot({path:test.info().outputPath("impact.png")});
    await explorer.getByLabel("Filter paths").fill("banner");
    await explorer.getByLabel("Result type").selectOption("incomplete");
    await button("List").click();
    await checkPaths([expected[1]]);
    await expect(evidence).toContainText("unresolved component");
    await explorer.getByLabel("Filter paths").fill("nomatch");
    await expect(explorer.getByText("No matching paths.")).toBeVisible();
    await explorer.getByLabel("Filter paths").clear();
    await explorer.getByLabel("Result type").selectOption("");
    await explorer.getByLabel("Start node").selectOption("Button");
    await explorer.getByLabel("Direction").selectOption("reverse");
    await button("Button uses ← --alias alias ← --base").press("Enter");
    await expect(evidence).toContainText("ui #1.css:3:3");
    expect(await page.locator(".report").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}
