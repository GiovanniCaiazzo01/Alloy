export default {
  stories: ["../stories/*.stories.tsx"],
  viteFinal: (config: import("vite").UserConfig) => ({ ...config, base: "/" }),
  framework: "@storybook/react-vite",
};
