// Builds the standalone platform-neutral Core tarball (`bot-tavern-core`) with zero native dependencies.
import { packSingleFileCli } from "./pack-lib.mjs";

await packSingleFileCli({
  packageName: "bot-tavern-core",
  binName: "bot-tavern-core",
  sourcePkgJson: "packages/core/package.json",
  readmePath: "packages/core/README.md",
  directory: "packages/core",
  entryPoint: "packages/core/src/cli.ts",
  stageName: "core",
  versionMacro: "__CORE_VERSION__",
});
