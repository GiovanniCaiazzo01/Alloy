import { test, expect, type Page } from "@playwright/test";
import type { Edge, StudioEvent } from "../src/studioProtocol";

const site = (file: string, line: number) => ({file, line, column:3});
const link = (from: string, to: string, type: string, evidence: string, file: string, line: number): Edge =>
  ({from, to, type, evidence, source:site(file,line)});
const nodes = (edges: Edge[], ...more: string[]) => [...new Set([...edges.flatMap(e => [e.from,e.to]),...more])];

async function openGraph(page: Page, snapshot: StudioEvent["snapshot"], start: string, value = "#b4441f") {
  const event: StudioEvent = {
    version:1,id:"local",workspace:"Store",root:"/work/Store",status:"ready",stale:false,snapshot,
    registry:[{name:start,kind:"token",context:":root",source:site("theme.css",4),range:{value,revision:"1",start:0,end:7}}],
  };
  await page.route("https://**", route => route.abort());
  await page.routeWebSocket("**/events", socket => socket.send(JSON.stringify(event)));
  await page.goto("./#" + "a".repeat(64));
  await expect(page.getByText(/nodes indexed/)).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox",{name:/Search commands/});
  await search.fill(start);
  await search.press("Enter");
  const explorer = page.getByRole("region",{name:"Impact explorer"});
  return {
    explorer, evidence:explorer.getByRole("region",{name:"Path evidence"}),
    button:(name: string) => explorer.getByRole("button",{name,exact:true}),
    node:(id: string) => explorer.locator(`.impactNode[title="${id}"]`),
  };
}

async function violations(page: Page) {
  await page.addScriptTag({path:"node_modules/axe-core/axe.min.js"});
  return page.locator(".impact").evaluate(async el => {
    const {axe} = window as unknown as {axe: typeof import("axe-core")};
    const scan = await axe.run(el);
    return scan.violations.filter(v => ["critical","serious"].includes(v.impact ?? ""))
      .map(v => [v.id,v.nodes.map(n => [n.html,n.failureSummary])]);
  });
}

const card = "RouteCard@src/RouteCard.tsx:12:17";
const alpine = [
  link("--primary-500","--action-background","alias","confirmed","theme.css",9),
  link("--primary-500","--text-accent","alias","confirmed","theme.css",10),
  link("--action-background",card,"uses","confirmed","src/RouteCard.tsx",12),
  link("--text-accent",card,"uses","observed","src/RouteCard.tsx",14),
  link(card,"route:/routes","route","inferred","app/routes/page.tsx",6),
  link(card,"route:/planner","route","inferred","app/planner/page.tsx",6),
];

test("one source branches to a shared component and both affected routes", async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  const {explorer,evidence,button,node} = await openGraph(page,{nodes:nodes(alpine,"route:/help"),edges:alpine,incomplete:[]},"--primary-500");
  await expect(explorer.getByRole("heading",{name:"2 routes follow --primary-500"})).toBeVisible();
  await expect(explorer.locator(".impactNode")).toHaveCount(7);
  for (const id of nodes(alpine)) await expect(node(id)).toHaveCount(1);
  await expect(explorer.locator(".impactDrawing > svg > path")).toHaveCount(6);

  // Every link evidence and source survives on both branches.
  await expect(node("route:/routes")).toHaveAttribute("aria-pressed","true");
  await expect(evidence.getByRole("listitem")).toHaveCount(5);
  for (const place of ["theme.css:9:3","theme.css:10:3","src/RouteCard.tsx:12:3","src/RouteCard.tsx:14:3","app/routes/page.tsx:6:3"])
    await expect(evidence.getByText(place,{exact:true})).toBeVisible();
  await expect(evidence.getByRole("listitem").filter({hasText:"--text-accent → "+card})).toContainText("observed");

  // The route that is not selected is still drawn as affected.
  const style = (id: string) => explorer.locator(".impactNode").filter({hasText:id}).evaluate(el => {
    const {borderTopColor,borderTopStyle} = getComputedStyle(el);
    return borderTopColor + " " + borderTopStyle;
  });
  expect(await style("/planner")).toBe(await style("/routes"));
  expect(await style("/help")).not.toBe(await style("/planner"));
  await expect(explorer.locator(".impactNode.off")).toHaveText("/helpNot affected");
  const strokes = await explorer.locator(".impactDrawing > svg > path").evaluateAll(all => all.map(el => getComputedStyle(el).stroke));
  expect(new Set(strokes).size).toBe(1);

  // The sample keeps the token chosen in Studio while the route changes.
  const sample = explorer.getByRole("complementary",{name:"Live sample"});
  await expect(sample).toContainText("#b4441f");
  await expect(sample.locator("i")).toHaveCSS("background-color","rgb(180, 68, 31)");

  const map = explorer.getByRole("group",{name:"Dependency map"});
  await map.focus();
  await page.keyboard.press("Tab");
  await expect(node("route:/routes")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(node("route:/planner")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(evidence.getByRole("heading")).toHaveText("Evidence for /planner");
  await page.keyboard.press("ArrowLeft");
  await expect(node(card)).toBeFocused();
  await expect(node(card)).toHaveCSS("outline-style","solid");
  await expect(node(card)).toHaveAttribute("aria-pressed","false");
  await page.keyboard.press("ArrowLeft");
  await expect(node("--action-background")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(node("--text-accent")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(node("--primary-500")).toBeFocused();
  await page.keyboard.press("+");
  await expect(explorer).toContainText("125%");
  await expect(node(card)).toContainText("uses · confirmed, observed · via --action-background, --text-accent");
  await page.keyboard.press("0");
  await expect(explorer).toContainText("100%");

  const filter = explorer.getByLabel("Filter paths");
  await filter.fill("/routes");
  await filter.press("Enter");
  await expect(node("route:/routes")).toBeFocused();
  await expect(node("route:/planner")).toHaveCount(0);
  await button("List").press("Enter");
  await expect(filter).toHaveValue("/routes");
  await expect(node("route:/routes")).toHaveAttribute("aria-pressed","true");
  await expect(node("route:/routes")).toHaveText("/routesRouteroute · inferred · via RouteCard");
  await button("Map").press("Enter");
  await expect(node("route:/routes")).toHaveAttribute("aria-pressed","true");
  await expect(sample).toContainText("#b4441f");

  for (const theme of ["light","dark","contrast"]) {
    await page.evaluate(value => {document.documentElement.dataset.studioTheme = value;},theme);
    const luminance = await explorer.locator(".impactField").evaluate(el =>
      Math.max(...getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number)));
    expect(luminance).toBeLessThan(32);
    expect(await violations(page)).toEqual([]);
  }
});

const edges = [
  ["--base","--alias"], ["--alias","Button"], ["--alias","Banner"],
  ["--alias","--loop"], ["--loop","--alias"], ["Banner","Checkout"],
].map(([from,to],i) => ({
  ...link(from,to,to.startsWith("--") ? "alias" : "uses","confirmed","ui #1.css",i+3),
  additionalSources:i === 2 ? [site("ui #1.css",28)] : [],
}));
const broken = {nodes:nodes(edges),edges,
  incomplete:[{node:"Checkout",source:{file:"Checkout.tsx",line:13,column:4},reason:"unresolved component"}]};

for (const width of [390,1440]) {
  test("map and list preserve filters, selection and evidence at " + width, async ({page}) => {
    await page.setViewportSize({width,height:900});
    const {explorer,evidence,button,node} = await openGraph(page,broken,"--base");
    const all = nodes(edges);
    // A phone starts from the indented list. The map stays available.
    await expect(button(width === 390 ? "List" : "Map")).toHaveAttribute("aria-pressed","true");
    await button("Map").click();
    for (const id of all) await expect(node(id)).toHaveCount(1);
    expect(await violations(page)).toEqual([]);
    await button("Zoom out").click();
    await expect(node("Button")).toHaveText("Button");
    await button("Zoom in").click();
    await button("Zoom in").click();
    await expect(node("Button")).toContainText("uses · confirmed · via --alias");
    await node("Checkout").click();
    await expect(evidence).toContainText("unresolved component");
    await expect(evidence).toContainText("Checkout.tsx:13:4");
    await expect(evidence.getByRole("listitem")).toHaveCount(3);
    await expect(evidence.locator('a[href="vscode://file/work/Store/ui%20%231.css:28:3"]')).toHaveCount(1);
    const before = await evidence.innerText();
    const map = explorer.locator(".impactMap");
    let pan = 0;
    if (width === 390) {
      await map.evaluate(el => {el.scrollLeft=0; el.scrollIntoView({block:"center"});});
      const box = (await map.boundingBox())!;
      await page.mouse.move(box.x+240,box.y+12);
      await page.mouse.down();
      await page.mouse.move(box.x+125,box.y+12,{steps:5});
      await page.mouse.up();
      expect(await map.evaluate(el => el.scrollLeft)).toBe(115);
      await map.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => map.evaluate(el => el.scrollLeft)).toBeGreaterThan(115);
      // Let the browser finish its smooth key scroll before leaving the map.
      await expect.poll(async () => {
        const last = pan;
        pan = await map.evaluate(el => el.scrollLeft);
        return pan === last;
      },{intervals:[150]}).toBe(true);
    }
    pan = await map.evaluate(el => el.scrollLeft);
    await button("List").press("Enter");
    for (const id of all) await expect(node(id)).toHaveCount(1);
    await expect(node("Checkout")).toHaveAttribute("aria-pressed","true");
    expect(await evidence.innerText()).toBe(before);
    const indent = (id: string) => node(id).evaluate(el => el.getBoundingClientRect().left);
    expect(await indent("--alias")).toBeGreaterThan(await indent("--base"));
    expect(await indent("Checkout")).toBeGreaterThan(await indent("Banner"));
    await node("--loop").press("Space");
    await expect(evidence).toContainText("In a cycle with --alias");
    await expect(evidence).toContainText("--loop → --alias");
    await explorer.getByRole("button",{name:/View evidence/}).press("Enter");
    await expect(evidence.getByRole("link").first()).toBeInViewport();
    await button("Map").press("Enter");
    expect(await map.evaluate(el => el.scrollLeft)).toBe(pan);
    await expect(node("--loop")).toHaveAttribute("aria-pressed","true");
    await expect(node("--loop")).toContainText("Cycle");
    await expect(explorer).toContainText("125%");
    await button("Reset view").click();
    await expect(explorer).toContainText("100%");
    await page.screenshot({path:test.info().outputPath("impact.png")});
    await explorer.getByLabel("Filter paths").fill("checkout");
    await explorer.getByLabel("Result type").selectOption("incomplete");
    await button("List").click();
    // The match and the path to it stay. Other branches go.
    await expect(explorer.locator(".impactNode")).toHaveCount(4);
    await expect(explorer.getByRole("status").filter({hasText:"/"})).toHaveText("1 / 6");
    await expect(evidence).toContainText("unresolved component");
    await explorer.getByLabel("Filter paths").fill("nomatch");
    await expect(explorer.getByText("No matching paths.")).toBeVisible();
    await explorer.getByLabel("Filter paths").clear();
    await explorer.getByLabel("Result type").selectOption("cycles");
    await expect(explorer.getByRole("status").filter({hasText:"/"})).toHaveText("2 / 6");
    await explorer.getByLabel("Result type").selectOption("");
    await expect(node("--loop")).toHaveAttribute("aria-pressed","true");
    await explorer.getByLabel("Start node").selectOption("Button");
    await explorer.getByLabel("Direction").selectOption("reverse");
    await node("--base").press("Enter");
    await expect(evidence).toContainText("--alias ← --base");
    await expect(evidence).toContainText("ui #1.css:3:3");
    expect(await page.locator(".report").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}

test("a large project starts from groups and drills down by keyboard", async ({page}) => {
  const areas = ["shop","account","planner","search","help","admin"];
  const large = areas.flatMap(area => Array.from({length:80},(_,i) => {
    const id = `Item${i}@components/${area}/Item${i}.tsx:1:17`;
    return [link(area === "help" ? "--muted" : "--action",id,"uses","confirmed",`components/${area}/Item${i}.tsx`,1),
      ...i < 5 ? [link(id,`route:/${area}/${i}`,"route","inferred",`app/${area}/${i}/page.tsx`,1)] : []];
  }).flat());
  large.push(link("--brand","--action","alias","confirmed","theme.css",1));
  const {explorer,evidence,button,node} = await openGraph(page,{nodes:nodes(large),edges:large,incomplete:[]},"--brand");
  await expect(explorer.getByRole("status").filter({hasText:"/"})).toHaveText("427 / 427");
  await expect(explorer).toContainText("50%");
  // The start, its role, five areas, their five route groups and the unaffected routes.
  await expect(explorer.locator(".impactNode")).toHaveCount(13);
  await expect(button("5 routes Not affected")).toBeVisible();
  const heading = await evidence.getByRole("heading").innerText();
  const shop = button("components/shop Component × 80");
  await shop.focus();
  await page.keyboard.press("Enter");
  await expect(shop).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveAttribute("title",/components\/shop/);
  await expect(explorer.locator(".impactNode")).toHaveCount(92);
  await expect(evidence.getByRole("heading")).toHaveText(heading);
  await page.keyboard.press("Enter");
  await expect(evidence).toContainText("--action → Item");
  await button("List").press("Enter");
  await expect(explorer.locator(".impactNode")).toHaveCount(92);
  await explorer.locator('.impactNode[aria-pressed="true"]').focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(":focus")).toContainText("components/shopComponent × 80");
  await button("Map").press("Enter");
  // Searching a crowded graph shows the matches themselves.
  const filter = explorer.getByLabel("Filter paths");
  await filter.fill("route:/planner/3");
  await filter.press("Enter");
  await expect(node("route:/planner/3")).toBeFocused();
  await expect(explorer.locator(".impactNode")).toHaveCount(4);
  await filter.clear();
  await expect(explorer.locator(".impactNode")).toHaveCount(13);
  await button("Zoom in").click();
  await expect(explorer.locator(".impactNode")).toHaveCount(428);
  await button("Reset view").click();
  await expect(explorer.locator(".impactNode")).toHaveCount(13);
});

test("the demo sample shows the scene, theme and token open in Studio", async ({page}) => {
  await page.route("https://**", route => route.abort());
  await page.goto("./");
  const button = (name: string) => page.getByRole("button",{name,exact:true});
  await button("Scene").click();
  await page.getByLabel("Preview scene").selectOption("Dashboard");
  const hex = page.getByLabel("HEX",{exact:true});
  await hex.fill("#123456");
  await hex.press("Enter");
  await button("Graph").click();
  const sample = page.getByRole("complementary",{name:"Live sample"});
  await expect(sample).toContainText("primary.500 #123456");
  await expect(sample.getByRole("button",{name:"View report"})).toHaveCSS("background-color","rgb(18, 52, 86)");
  const action = sample.getByRole("article",{name:"RouteCard Standard"}).getByText("Plan this route");
  await expect(action).toHaveCSS("background-color","rgb(18, 52, 86)");
  // Zoom, filters and the list leave the card alone.
  await page.getByRole("button",{name:"Zoom in"}).click();
  await page.getByLabel("Filter paths").fill("background");
  await button("List").click();
  await expect(action).toHaveCSS("background-color","rgb(18, 52, 86)");
  await page.getByLabel("Filter paths").clear();
  await page.getByLabel("Start node").selectOption("primary.600");
  await expect(button("Selection · primary.600")).toBeVisible();
  await expect(sample).toContainText("primary.600");
  await sample.getByRole("button",{name:"View report"}).click();
  await expect(page.getByRole("complementary",{name:"Inspector"})).toContainText("background-brand-primary");
});
