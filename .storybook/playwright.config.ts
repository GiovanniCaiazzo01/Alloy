import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "studio.spec.ts",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:6006",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "npm run storybook -- --ci --no-version-updates --host 127.0.0.1 --exact-port",
    cwd: process.cwd(),
    url: "http://127.0.0.1:6006/iframe.html",
    env: { STORYBOOK_DISABLE_TELEMETRY: "1", npm_config_offline: "true" },
    timeout: 120000,
  },
});
