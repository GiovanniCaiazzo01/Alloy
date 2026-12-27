import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("review moved and recolored elements independently with the keyboard", async ({page}) => {
  // Each visual run starts its own browsers, which can exceed 30 seconds on a busy machine.
  test.slow();
  const dir = await mkdtemp(join(tmpdir(),"alloy-changes-"));
  let edited = false;
  let moved = false;
  const server = createServer((_,res) => res.writeHead(200,{"Content-Type":"text/html"}).end(
    `<style>:root{--accent:${edited?"blue":"red"}} div{position:absolute;width:40px;height:40px;top:10px}
    #badge{background:var(--accent);left:200px} #tile{background:black;left:${moved?80:10}px}</style>
    <div id="tile"></div><div id="badge"></div>`));
  try {
    await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No port");
    const file = join(dir,"fixture.json");
    await writeFile(file,JSON.stringify({url:"http://127.0.0.1:"+address.port,
      environment:"test",viewport:{width:320,height:100}}));
    const run = (mode:string) => promisify(execFile)(process.execPath,["crates/alloy-cli/src/visual.ts",mode,file,dir]);
    await run("record");
    edited = true;
    moved = true;
    const check = () => run("check").catch(error => {
      if (error.code !== 1) throw error;
      return error;
    });
    const {report} = JSON.parse((await check()).stdout);
    await page.route("https://**", route => route.abort());
    await page.goto("./");
    const button = (name:string) => page.getByRole("button",{name,exact:true});
    await button("Changes").press("Enter");
    const open = () => page.getByLabel("Open visual report").setInputFiles(report,{timeout:3000});
    await open();
    await expect(page.getByText("2 unresolved")).toBeVisible();
    await expect(page.getByText("--accent · red → blue")).toBeVisible();
    await expect(page.getByText("Probable cause",{exact:true})).toBeVisible({timeout:2000});
    await expect(page.getByText("--accent",{exact:true})).toBeVisible();
    await expect(page.getByText(/127\.0\.0\.1:.*:[12]:\d+–[12]:\d+/)).toHaveCount(2);
    await expect(page.getByText("10, 10, 40, 40 → 80, 10, 40, 40")).toBeVisible();
    for (const mode of ["Slider","Overlay","Heatmap","Side by side"]) {
      await button(mode).press("Space");
      await expect(button(mode)).toHaveAttribute("aria-pressed","true");
      if (mode === "Slider" || mode === "Overlay") {
        const range = page.getByRole("slider");
        await range.press("ArrowRight");
        await expect(range).toHaveValue("51");
        await range.press("End");
        await expect(page.getByAltText("Current")).toHaveCSS(mode === "Slider" ? "clip-path" : "opacity",
          mode === "Slider" ? "inset(0px 0% 0px 0px)" : "1");
      } else if (mode === "Heatmap") {
        const heat = page.getByAltText("Heatmap");
        await expect(heat).toBeVisible();
        expect(await heat.evaluate((img:HTMLImageElement) => {
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(img,0,0);
          return [15,85,155,205].map(x => ctx.getImageData(x,20,1,1).data[3]);
        })).toEqual([255,255,0,255]);
      } else {
        const left = await page.getByAltText("Baseline").boundingBox();
        const right = await page.getByAltText("Current").boundingBox();
        expect(left!.x+left!.width).toBeLessThanOrEqual(right!.x);
      }
    }
    await button("Approve #tile").press("Enter");
    await expect(page.getByText("1 unresolved")).toBeVisible();
    await page.reload();
    await open();
    await expect(button("Reopen #tile")).toBeVisible();
    await expect(button("Approve #badge")).toBeVisible();
    await page.setViewportSize({width:320,height:844});
    await button("Approve #badge").press("Space");
    await expect(page.getByText("0 unresolved")).toBeVisible();
    await button("Reopen #tile").press("Enter");
    await expect(page.getByText("1 unresolved")).toBeVisible();
    expect(await page.locator("main.report").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    moved = false;
    const isolated = JSON.parse((await check()).stdout);
    await page.getByLabel("Open visual report").setInputFiles(isolated.report);
    await expect(page.getByText("Confirmed by isolated replay",{exact:true})).toBeVisible();
    await expect(page.getByText("Probable cause",{exact:true})).toHaveCount(0);
  } finally {
    server.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test("a masked clock is listed and an unstable run cannot be approved", async ({page}) => {
  const dir = await mkdtemp(join(tmpdir(),"alloy-clock-"));
  let left = 10;
  const server = createServer((_,res) => res.writeHead(200,{"Content-Type":"text/html"}).end(
    `<style>div{position:absolute;top:10px;height:40px} #tile{background:black;width:40px;left:${left}px}
    #clock{left:180px;width:120px;text-indent:8px}</style><div id="tile"></div><div id="clock"></div>
    <script>document.getElementById("clock").textContent = performance.now().toFixed(1)</script>`));
  try {
    await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No port");
    const file = join(dir,"fixture.json");
    const run = async (mode:string,masks:string[]) => {
      await writeFile(file,JSON.stringify({url:"http://127.0.0.1:"+address.port,
        environment:"test",viewport:{width:320,height:100},masks}));
      const {stdout} = await promisify(execFile)(process.execPath,["crates/alloy-cli/src/visual.ts",mode,file,dir])
        .catch(error => error);
      return JSON.parse(stdout);
    };
    expect((await run("record",["#clock"])).status).toBe("recorded");
    left = 80;
    const moved = await run("check",["#clock"]);
    const unstable = await run("record",[]);
    await page.route("https://**", route => route.abort());
    await page.goto("./");
    await page.getByRole("button",{name:"Changes",exact:true}).click();
    const input = page.getByLabel("Open visual report");
    await input.setInputFiles(moved.report);
    await expect(page.getByText("Excluded from comparison · #clock · 180, 10, 120, 40")).toBeVisible();
    await page.getByRole("button",{name:/^#tile · /}).click();
    await expect(page.getByText("10, 10, 40, 40 → 80, 10, 40, 40")).toBeVisible();
    await expect(page.locator(".changeMark")).toHaveCount(2);
    await expect(page.getByText(/^Captured with · chromium \d/)).toBeVisible();
    await expect(page.getByText(/Not available in this browser/)).toHaveCount(0);
    const other = JSON.parse(await readFile(moved.report,"utf8"));
    await input.setInputFiles({name:"firefox.changes.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({...other,browser:"firefox 162.0.1",unavailable:["cause attribution"]}))});
    await expect(page.getByText("Captured with · firefox 162.0.1")).toBeVisible();
    await expect(page.getByText("Not available in this browser · cause attribution")).toBeVisible();
    await input.setInputFiles(unstable.report);
    await expect(page.getByText("Unstable capture")).toBeVisible();
    await expect(page.getByText(/Two visits to the same page disagreed/)).toBeVisible();
    await expect(page.getByRole("button",{name:/^Pixels in #clock · /})).toBeVisible();
    await expect(page.getByAltText("Second visit")).toBeVisible();
    await expect(page.getByRole("button",{name:/^Approve/})).toHaveCount(0);
  } finally {
    server.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test("theme approvals apply only to the reviewed token values", async ({page}) => {
  await page.route("https://**", route => route.abort());
  await page.goto("./");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  async function edit(name:string,value:string) {
    await button(name).click();
    const hex = page.getByLabel("HEX",{exact:true});
    await hex.fill(value);
    await hex.press("Enter");
  }
  await edit("primary.500","#123456");
  await edit("primary.700","#225544");
  await button("Changes").click();
  await expect(button("Approve primary.500")).toBeVisible();
  await button("Approve primary.500").press("Space");
  await page.reload();
  await expect(button("Reopen primary.500")).toBeVisible();
  await expect(button("Approve primary.700")).toBeVisible();
  await button("Studio").click();
  await edit("primary.500","#445566");
  await button("Changes").click();
  await expect(button("Approve primary.500")).toBeVisible();
});
