import type { Preview } from "@storybook/react-vite";
import "../src/app.css";

const preview: Preview = {
  parameters: { layout: "fullscreen" },
  globalTypes: {
    theme: {
      toolbar: {
        title: "Appearance",
        dynamicTitle: true,
        items: [
          { value: "light", title: "Titanium" },
          { value: "dark", title: "Graphite" },
          { value: "contrast", title: "High Contrast" },
        ],
      },
    },
    fixture: {
      toolbar: {
        title: "Data",
        dynamicTitle: true,
        items: ["Demo data", "Worst case", "Empty", "One", "1000 rows"],
      },
    },
  },
  initialGlobals: { theme: "light", fixture: "Demo data" },
  decorators: [
    (Story, { globals }) => (
      <div data-studio-theme={globals.theme} style={{ minHeight: "100dvh", padding: "1rem" }}>
        <Story />
      </div>
    ),
  ],
};
export default preview;
