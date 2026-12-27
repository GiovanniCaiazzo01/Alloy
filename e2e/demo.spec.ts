import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test("Pages demo shows token impact and round-trips through standalone HTML offline", async ({ page, baseURL }, info) => {
  let offlineFile = "";
  const unexpected: string[] = [];
  await page.route("**/*", route => {
    const url = route.request().url();
    if (offlineFile ? url === offlineFile : url.startsWith(baseURL!)) return route.continue();
    unexpected.push(url);
    return route.abort();
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/Alloy/");
  await page.getByRole("button", { name: /Open project/ }).click();
  await button("Explore demo").click();
  await expect(page.getByRole("button", { name: /Open project · Alloy demo/ })).toBeVisible();
  const hex = page.getByLabel("HEX", { exact: true });
  await hex.fill("#123456");
  await hex.press("Enter");
  await button("Scene").click();
  await expect(button("Login")).toHaveCSS("background-color", "rgb(18, 52, 86)");
  await button("Graph").click();
  await expect(page.getByRole("region", { name: "Path evidence" }).getByText("primary.500 → background-brand-primary")).toBeVisible();
  await button("Studio").click();
  await button("Export").click();
  await button("Alloy JSON").click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download" }).click();
  await (await download).saveAs(info.outputPath("alloy.json"));
  const html = await page.request.get("./portable.html");
  expect(html.ok()).toBe(true);
  const file = info.outputPath("studio.html");
  await writeFile(file, await html.body());
  offlineFile = pathToFileURL(file).href;
  await page.context().setOffline(true);
  await page.goto(offlineFile);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /^data:/);
  await expect(hex).toHaveValue("#FFC404");
  await button("Import").click();
  await page.getByLabel("JSON file").setInputFiles(info.outputPath("alloy.json"));
  await button("Replace").click();
  await button("Apply import").click();
  await expect(hex).toHaveValue("#123456");
  await button("Scene").click();
  await expect(button("Login")).toHaveCSS("background-color", "rgb(18, 52, 86)");
  await page.reload();
  await expect(hex).toHaveValue("#123456");
  await button("Export").click();
  await expect(page.getByLabel("Export output")).toHaveValue(/--color-primary-500: #123456/);
  expect(unexpected).toEqual([]);
});

test("Pages and the standalone file carry the third-party license texts", async ({ page }) => {
  const notices = await (await page.request.get("/Alloy/licenses.txt")).text();
  for (const holder of [
    "Meta Platforms", "Material-UI SAS", "Floating UI contributors", "Paweł Kuna",
    "Vlad Shilov", "Tailwind Labs", "The Inter Project Authors", "SIL OPEN FONT LICENSE",
    "The Rust Project Developers", "Unicode, Inc.",
  ]) expect(notices).toContain(holder);
  expect(await (await page.request.get("/Alloy/portable.html")).text()).toContain(notices);
});
