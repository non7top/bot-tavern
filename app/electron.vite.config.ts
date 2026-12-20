import { builtinModules } from "node:module";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Everything except Electron and Node builtins is bundled, so the packaged app ships no node_modules.
const external = ["electron", ...builtinModules, ...builtinModules.map((mod) => `node:${mod}`)];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: "src/main/index.ts" }, external },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: "src/preload/index.ts" },
        output: { entryFileNames: "[name].js" },
        external,
      },
    },
  },
  renderer: {
    root: "src/renderer",
    build: { rollupOptions: { input: { index: "src/renderer/index.html" } } },
    plugins: [react()],
  },
});
