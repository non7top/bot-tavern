import { builtinModules } from "node:module";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Everything except Electron and Node builtins is bundled.
const external = ["electron", ...builtinModules, ...builtinModules.map((mod) => `node:${mod}`)];
// so-peercred finds its native binary relative to its own file; bundled, it silently verifies no sender.
const native = [/^so-peercred(\/|$)/];

export default defineConfig({
  main: {
    define: { __BUILD_REF__: JSON.stringify(process.env.BOT_TAVERN_BUILD_REF || "dev") },
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: "src/main/index.ts" }, external: [...external, ...native] },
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
