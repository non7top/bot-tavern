import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

export function resolvePackVersion(argv = process.argv) {
  const versionFlag = argv.indexOf("--version");
  const version = versionFlag > 0 ? argv[versionFlag + 1] : readJson("package.json").version;
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`not a version: ${version}`);
  }
  const ref = process.env.BOT_TAVERN_BUILD_REF;
  return { version, label: ref ? `${version} (${ref})` : version };
}

export async function packSingleFileCli({
  packageName,
  binName,
  sourcePkgJson,
  readmePath,
  directory,
  entryPoint,
  stageName,
  versionMacro,
  external = [],
  dependencies = {},
  os,
}) {
  const { version, label } = resolvePackVersion();
  const stage = path.join(root, "pack", stageName);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  await build({
    entryPoints: [path.join(root, entryPoint)],
    outfile: path.join(stage, "cli.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external,
    define: { [versionMacro]: JSON.stringify(label) },
    legalComments: "none",
  });
  fs.chmodSync(path.join(stage, "cli.js"), 0o755);

  const pkg = readJson(sourcePkgJson);
  const manifest = {
    name: packageName,
    version,
    description: pkg.description,
    license: "Apache-2.0",
    type: "module",
    bin: { [binName]: "cli.js" },
    files: ["cli.js", "README.md", "LICENSE", "NOTICE"],
    engines: pkg.engines,
    ...(os ? { os } : {}),
    ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    repository: { type: "git", url: "git+https://github.com/non7top/bot-tavern.git", directory },
    homepage: "https://github.com/non7top/bot-tavern#readme",
    bugs: { url: "https://github.com/non7top/bot-tavern/issues" },
  };
  fs.writeFileSync(path.join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.copyFileSync(path.join(root, readmePath), path.join(stage, "README.md"));
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(stage, "LICENSE"));
  fs.copyFileSync(path.join(root, "NOTICE"), path.join(stage, "NOTICE"));

  const out = path.join(root, "pack");
  execFileSync("npm", ["pack", "--pack-destination", out], { cwd: stage, stdio: "inherit" });
  console.log(path.join(out, `${packageName}-${version}.tgz`));
}
