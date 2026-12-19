import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  base: process.env.SINGLE ? "./" : "/Alloy/",
  plugins: [
    ...(process.env.SINGLE ? [viteSingleFile()] : []),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
