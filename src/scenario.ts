export const fixtures = ["Loading","Empty","Error","Success"] as const;
export const reports = ["Revenue","Expenses"] as const;
export const themes = ["Light","Dark","Current"] as const;
type Fixture = typeof fixtures[number];
type Report = typeof reports[number];
export type Focus = "Reports" | Report | "Report fixture" | "Report entries";
export type Step =
  | { kind:"focus"; value:Focus }
  | { kind:"menu"; value:boolean }
  | { kind:"report"; value:Report }
  | { kind:"fixture"; value:Fixture }
  | { kind:"scroll"; value:number }
  | { kind:"theme"; value:typeof themes[number] };

export type Dashboard = {
  menu:boolean; report:Report; fixture:Fixture; scroll:number; focus?:Focus;
};
export const initialDashboard: Dashboard = {menu:false, report:"Revenue", fixture:"Success", scroll:0};

export function advance(state: Dashboard, step: Step): Dashboard {
  switch (step.kind) {
    case "report": return {...state, report:step.value, menu:false, scroll:0, focus:"Reports"};
    case "fixture": return {...state, fixture:step.value, scroll:0};
    case "theme": return state;
    default: return {...state, [step.kind]:step.value};
  }
}

const outcome = {Loading:"Loading entries…",Empty:"No entries",Error:"Could not load entries",Success:"Entry 1 · $"};

export function name(step: Step, index: number) {
  return `Step ${index+1} · ${step.kind} ${step.value}`;
}

/** What a rendered Dashboard shows instead of the step's result, if anything. */
export function divergence(frame: Element, step: Step): string | undefined {
  const entries = frame.querySelector("[aria-label='Report entries']");
  const text = (selector: string) => frame.querySelector(selector)?.textContent ?? "nothing";
  let found: string, matches: boolean;
  switch (step.kind) {
    case "theme":
      // The visible title is translated.
      found = frame.getAttribute("data-frame-theme") ?? "nothing";
      matches = found === step.value;
      break;
    case "menu":
      found = frame.querySelector(".orbitReports [aria-expanded]")?.getAttribute("aria-expanded") ?? "nothing";
      matches = found === String(step.value);
      break;
    case "focus": {
      const target = frame.querySelector(".orbitReports [data-focused=true]");
      found = target?.getAttribute("aria-label") ?? target?.textContent ?? "nothing";
      matches = found === step.value;
      break;
    }
    case "report":
      found = text(".orbitReports h3");
      matches = found === step.value;
      break;
    case "fixture":
      found = text(".orbitReports [role=status], .orbitReports [role=region] > div, .orbitReports p");
      matches = found.includes(outcome[step.value]);
      break;
    case "scroll":
      found = entries ? String(Math.round(entries.scrollTop)) : "nothing";
      matches = found === String(step.value);
  }
  return matches ? undefined : found;
}

// Generate only known Dashboard operations. Never serialize DOM text, URLs or layout data.
// Each check starts its error with the step name, whichever reporter prints it.
function instructions(step:Step, label:string): string[] {
  const value = JSON.stringify(step.value);
  switch (step.kind) {
    case "theme": return [
      `await page.getByLabel("Frame theme").selectOption(${value});`,
      `await expect(frame.locator(":scope > button"), ${label}).toContainText(${value});`,
    ];
    case "menu": return [
      'await menu.click();',
      `await expect(menu, ${label}).toHaveAttribute("aria-expanded", "${step.value}");`,
    ];
    case "focus": {
      const locator = step.value==="Report fixture" || step.value==="Report entries"
        ? `frame.getByLabel(${value})` : `button(${value})`;
      return [`await ${locator}.focus();`,`await expect(${locator}, ${label}).toBeFocused();`];
    }
    case "report": return [
      `await button(${value}).click();`,
      `await expect(frame.getByRole("heading", { name: ${value} }), ${label}).toBeVisible();`,
    ];
    case "fixture": {
      return [
        `await frame.getByLabel("Report fixture").selectOption(${value});`,
        `await expect(frame, ${label}).toContainText("${outcome[step.value]}");`,
      ];
    }
    case "scroll": return [
      `await entries.evaluate(el => el.scrollTop = ${value});`,
      `await expect.poll(() => entries.evaluate(el => el.scrollTop), { message: ${label} }).toBe(${value});`,
    ];
  }
}

export function exportScenario(steps:Step[], widths:number[]) {
  const script = `import { test, expect } from "@playwright/test";

// Use a clean context with baseURL pointing to the local Alloy preview.
for (const width of ${JSON.stringify([...new Set(widths)])}) {
  test("Orbit dashboard at " + width + "px", async ({ page, baseURL }) => {
    // Refuse anything that could change data or leave the local preview.
    const blocked: string[] = [];
    await page.route("**/*", route => {
      const call = route.request();
      if (["GET", "HEAD"].includes(call.method()) && new URL(call.url()).origin === new URL(baseURL!).origin)
        return route.continue();
      blocked.push(call.method() + " " + call.url());
      return route.abort();
    });
    await page.goto("./");
    await page.getByRole("button", { name: "Orbit", exact: true }).click();
    await page.getByRole("button", { name: "Interact", exact: true }).click();
    await page.getByLabel("Frame viewport").selectOption(String(width));
    await page.getByText("Align row", { exact: true }).click();
    const frame = page.locator(".orbitFrame").first();
    const button = (name: string) => frame.getByRole("button", { name, exact: true });
    const menu = button("Reports");
    const entries = frame.getByLabel("Report entries");

    ${steps.map((step,i) => {
      const label = JSON.stringify(name(step,i));
      return `await test.step(${label}, async () => {
      ${instructions(step,label).join("\n      ")}
    });`;
    }).join("\n    ")}
    expect(blocked).toEqual([]);
  });
}
`;
  const link = document.createElement("a");
  link.download = "orbit.spec.ts";
  link.href = URL.createObjectURL(new Blob([script],{type:"text/plain"}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}
