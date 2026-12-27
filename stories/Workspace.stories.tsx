import type { StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { DEFAULT_PRESET } from "../src/constants";
import { home } from "../src/preferences";
import { Components, type Choice } from "../src/Components";
import { SourceSelection } from "../src/Palette";
import type { Definition } from "../src/studioProtocol";
import { ProjectView } from "../src/Workspace";

export default { title: "Studio/Workspace" };

function GraphFixture({ fixture }: { fixture: string }) {
  const [selected, pick] = useState("primary.500");
  const names = {
    "Demo data": ["background-brand-primary", "text-accent"],
    "Worst case": ["background-navigation-secondary-interactive-pressed", "a", "border-focus"],
    Empty: [],
    One: ["accent"],
    "1000 rows": Array.from({ length: 1000 }, (_, i) => "surface-" + i),
  };
  const roles = names[fixture as keyof typeof names] ?? names["Demo data"];
  const theme = {
    ...DEFAULT_PRESET,
    semantics: roles.map(name => ({ type: "color" as const, name, value: "primary.500" })),
  };
  return <ProjectView page="Graph" t={theme} origin={theme} current={home}
    start={selected} change={pick} selected={selected} pick={pick} tr={en => en} />;
}

export const Graph: StoryObj = {
  render: (_, { globals }) => <GraphFixture key={globals.fixture} fixture={globals.fixture} />,
};

const libraries: Record<string, Definition[]> = {
  "Demo data": [
    { kind: "component", name: "RouteCard", source: { file: "src/RouteCard.tsx", line: 12, column: 1 },
      variants: { state: ["standard", "saved", "closed"] }, inferred: { density: ["compact"] } },
    { kind: "component", name: "ForecastRow", source: { file: "src/ForecastRow.tsx", line: 4, column: 1 } },
  ],
  "Worst case": [
    { kind: "component", name: "InternationalizedPaymentConfirmationDialogWithFallback",
      source: { file: "packages/commerce/src/checkout/confirmation/PaymentConfirmation.tsx", line: 1284, column: 14 },
      variants: { tone: ["quiet", "loud"], "very-long-axis-name-without-spaces": ["interactive-pressed-inverse", "標題文字"] } },
    { kind: "component", name: "RouteCard", source: { file: "src/a/RouteCard.tsx", line: 1, column: 1 } },
    { kind: "component", name: "RouteCard", source: { file: "src/b/RouteCard.tsx", line: 1, column: 1 } },
  ],
  One: [{ kind: "component", name: "A", source: { file: "a.tsx", line: 1, column: 1 } }],
  "1000 rows": Array.from({ length: 1000 }, (_, i) => ({
    kind: "component", name: "Component" + i, source: { file: `src/Component${i}.tsx`, line: 1, column: 1 },
  })),
};
const plain = (en: string) => en;

function ComponentsFixture({ fixture }: { fixture: string }) {
  const [component, choose] = useState<Choice>("RouteCard");
  const [selected, pick] = useState("primary.500");
  return <ProjectView page="Components" t={DEFAULT_PRESET} origin={DEFAULT_PRESET} current={home}
    start={selected} change={pick} selected={selected} pick={pick} tr={plain}
    components={<Components t={DEFAULT_PRESET} registry={libraries[fixture]} component={component} choose={choose}
      source={typeof component !== "string" && <SourceSelection item={component} root="/work/alpine-web" tr={plain} />}
      selected={selected} pick={pick} tr={plain} />} />;
}

/** Studio adds this action when a token was opened from an inspected element. */
export const Return: StoryObj = {
  render: () => <ProjectView page="Overview" back={() => {}} t={DEFAULT_PRESET} origin={DEFAULT_PRESET} current={home}
    start="primary.500" change={() => {}} selected="primary.500" pick={() => {}} tr={plain} />,
};

export const ComponentLibrary: StoryObj = {
  render: (_, { globals }) => <ComponentsFixture key={globals.fixture} fixture={globals.fixture} />,
};
