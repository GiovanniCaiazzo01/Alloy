import type { StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { DEFAULT_PRESET } from "../src/constants";
import { home } from "../src/preferences";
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
