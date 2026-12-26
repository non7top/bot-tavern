// Builds the single-file hub package that `npx` runs: the workspace packages are bundled in,
// claude-chatter stays an npm dependency because it loads a native module next to its own files.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

const versionFlag = process.argv.indexOf("--version");
const version = versionFlag > 0 ? process.argv[versionFlag + 1] : readJson("package.json").version;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`not a version: ${version}`);
}

const ref = process.env.BOT_TAVERN_BUILD_REF;
const label = ref ? `${version} (${ref})` : version;

const stage = path.join(root, "pack", "hub");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

await build({
  entryPoints: [path.join(root, "hub/src/cli.ts")],
  outfile: path.join(stage, "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["claude-chatter"],
  define: { __HUB_VERSION__: JSON.stringify(label) },
  legalComments: "none",
});
fs.chmodSync(path.join(stage, "cli.js"), 0o755);

const hub = readJson("hub/package.json");
const manifest = {
  name: "bot-tavern-hub",
  version,
  description: hub.description,
  license: "Apache-2.0",
  type: "module",
  bin: { "bot-tavern-hub": "cli.js" },
  files: ["cli.js", "README.md", "LICENSE", "NOTICE"],
  engines: hub.engines,
  os: ["linux", "darwin"],
  dependencies: { "claude-chatter": hub.dependencies["claude-chatter"] },
  repository: { type: "git", url: "git+https://github.com/non7top/bot-tavern.git", directory: "hub" },
  homepage: "https://github.com/non7top/bot-tavern#readme",
  bugs: { url: "https://github.com/non7top/bot-tavern/issues" },
};
fs.writeFileSync(path.join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
fs.copyFileSync(path.join(root, "hub/README.md"), path.join(stage, "README.md"));
fs.copyFileSync(path.join(root, "LICENSE"), path.join(stage, "LICENSE"));
fs.copyFileSync(path.join(root, "NOTICE"), path.join(stage, "NOTICE"));

const out = path.join(root, "pack");
execFileSync("npm", ["pack", "--pack-destination", out], { cwd: stage, stdio: "inherit" });
console.log(path.join(out, `bot-tavern-hub-${version}.tgz`));
