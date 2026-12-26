import { readFileSync } from "node:fs";
import { studioDefines } from "./scripts/studio-engine.ts";
import { thirdPartyLicenses } from "./scripts/third-party.ts";
import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";

const single = Boolean(process.env.SINGLE);
export default defineConfig({
  base: single ? "./" : "/Alloy/",
  define: studioDefines(),
  build: { copyPublicDir: !single },
  plugins: [
    single && {
      name: "inline-studio-icon",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const icon = readFileSync("public/favicon.svg", "base64");
          return html.replace("/favicon.svg", "data:image/svg+xml;base64," + icon);
        },
      },
    },
    thirdPartyLicenses(single),
    single && viteSingleFile(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
