import { test, expect } from "@playwright/test";
import type { Definition, StudioEvent } from "../src/studioProtocol";

test.beforeEach(async ({ page }) => {
  await page.route("https://**", route => route.abort());
});

test("restore focus, change shortcuts and navigate commands and tokens", async ({ page }) => {
  await page.goto("./");
  const trigger = page.getByLabel("Search tokens", {exact:true});
  await trigger.focus();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog").getByRole("combobox", {name:/Search commands/});
  await expect(search).toBeFocused();
  await search.fill("unknown result");
  await expect(page.getByText("No results",{exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Meta+k");
  await page.getByLabel("Shortcut").selectOption("Shift+K");
  await search.fill("Overview");
  await search.press("Enter");
  await expect(page.locator(".report h2")).toHaveText("Overview");
  await page.reload();
  await expect(page.locator(".report h2")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(search).toHaveCount(0);
  await page.keyboard.press("Control+Shift+k");
  await expect(search).toBeFocused();
  await search.fill("primary.700");
  await search.press("Enter");
  await expect(page.locator(".selected h2")).toHaveText("primary.700");
});

for (const width of [320, 1440]) {
  test("select a partial result and retain it across cancellation and retry at " + width, async ({page}) => {
    await page.setViewportSize({width,height:844});
    const component: Definition = {
      name:"PaymentConfirmationButton",kind:"component",variants:{tone:["quiet","loud"]},
      source:{file:"checkout/Button.tsx",line:2,column:17},
    };
    const file = "packages/InternationalPaymentProcessing/日本語/Payment confirmation#2.tsx";
    const registry: Definition[] = [component,{...component,source:{file,line:28,column:14}},
      ...Array.from({length:1000},(_,i): Definition => ({
        kind:"token",name:"--color-neutral-" + i,source:{file:"theme.css",line:i+1,column:3},
      }))];
    const event: StudioEvent = {id:"local",workspace:"Store",root:"/work/Store",status:"linking",stale:false,registry};
    const requests: string[] = [];
    await page.routeWebSocket("**/events", socket => {
      socket.send(JSON.stringify(event));
      socket.onMessage(data => {
        requests.push(JSON.parse(String(data)).type);
        const status = requests.length === 1 ? "cancelled" : requests.length === 2 ? "error" : "ready";
        socket.send(JSON.stringify({...event,status,stale:status !== "ready",
          error:status === "error" ? "Scan failed" : undefined,
          snapshot:{nodes:["--ink"],edges:[],incomplete:[{source:{file:"cards.css"},reason:"missing token definition"}]},
        }));
      });
    });
    await page.goto("./#" + "a".repeat(64));
    await expect(page.getByText(/Partial results/)).toBeVisible();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog");
    const search = dialog.getByRole("combobox",{name:/Search commands/});
    await expect(search).toBeFocused();
    await search.fill("--color-neutral");
    await search.press("ArrowUp");
    await expect(dialog.getByRole("listbox").getByRole("option",{selected:true})).toContainText("--color-neutral-999");
    await search.fill("PaymentConfirmation");
    await search.press("ArrowDown");
    await expect(dialog.getByRole("listbox").getByRole("option",{selected:true})).toContainText("quiet, loud");
    await expect(dialog).toContainText("1 name conflict");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.addScriptTag({path:"node_modules/axe-core/axe.min.js"});
    const violations = await page.evaluate(async () => {
      const {axe} = window as unknown as {axe: typeof import("axe-core")};
      const scan = await axe.run("dialog");
      return scan.violations.filter(v => ["critical","serious"].includes(v.impact ?? "")).map(v => v.id);
    });
    expect(violations).toEqual([]);
    await page.screenshot({path:test.info().outputPath("palette.png")});
    await search.press("Enter");
    await expect(page.locator(".report h2")).toHaveText("Components");
    const selection = page.getByRole("region",{name:"Selected source"});
    await expect(selection).toContainText(file + ":28:14");
    await expect(selection.getByRole("link")).toHaveAttribute("href",
      "vscode://file/work/Store/" + file.split("/").map(encodeURIComponent).join("/") + ":28:14");
    await page.getByRole("button",{name:"Cancel indexing"}).click();
    await expect(page.getByText(/Indexing cancelled/)).toBeVisible();
    await expect(selection).toContainText(file);
    await page.getByText(/Activity ·/).click();
    await expect(page.getByText(/missing token definition/)).toBeVisible();
    await page.getByRole("button",{name:"Reindex"}).click();
    await expect(page.getByText(/Scan failed/)).toBeVisible();
    await page.getByRole("button",{name:"Retry indexing"}).click();
    await expect(page.getByText(/1 node indexed/)).toBeVisible();
    await expect(selection).toContainText(file);
    expect(requests).toEqual(["cancel","index","index"]);
  });
}
