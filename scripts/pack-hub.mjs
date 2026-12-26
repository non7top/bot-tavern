// Builds the single-file hub package that `npx` runs: workspace packages are bundled in,
// claude-chatter stays an npm dependency because it loads a native module next to its own files.
import { packSingleFileCli, readJson } from "./pack-lib.mjs";

const hub = readJson("hub/package.json");

await packSingleFileCli({
  packageName: "bot-tavern-hub",
  binName: "bot-tavern-hub",
  sourcePkgJson: "hub/package.json",
  readmePath: "hub/README.md",
  directory: "hub",
  entryPoint: "hub/src/cli.ts",
  stageName: "hub",
  versionMacro: "__HUB_VERSION__",
  external: ["claude-chatter"],
  dependencies: { "claude-chatter": hub.dependencies["claude-chatter"] },
  os: ["linux", "darwin"],
});
