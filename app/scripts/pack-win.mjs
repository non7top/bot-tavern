import builder from "electron-builder";
import { appendNsisVersionKeys } from "./provenance.cjs";

const { Arch, Platform, build } = builder;

const versionFlag = "-c.extraMetadata.version=";
const versionArg = process.argv.slice(2).find((arg) => arg.startsWith(versionFlag));
const version = versionArg ? versionArg.slice(versionFlag.length) : undefined;

await build({
  targets: Platform.WINDOWS.createTarget(null, Arch.x64),
  publish: "never",
  ...(version ? { config: { extraMetadata: { version } } } : {}),
  effectiveOptionComputed: async ([_defines, commands]) => {
    appendNsisVersionKeys(commands, process.env);
    return false;
  },
});
