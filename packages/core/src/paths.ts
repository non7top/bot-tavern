import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

export interface CorePaths {
  stateDir: string;
  projectsPath: string;
  roomProjectsPath: string;
  pluginDataDir: string;
  socketPath: string;
  keyPath: string;
  clientsPath: string;
}

/** Platform-neutral paths so the core runs on Windows, macOS, and Linux. */
export function resolveCorePaths(
  env: NodeJS.ProcessEnv = process.env,
  home = os.homedir(),
  platform: string = process.platform,
): CorePaths {
  const baseState =
    platform === "win32"
      ? env.LOCALAPPDATA || path.join(home, "AppData", "Local")
      : env.XDG_STATE_HOME || path.join(home, ".local", "state");
  const stateDir = env.BOT_TAVERN_CORE_STATE_DIR || path.join(baseState, "bot-tavern-core");
  const socketDefault =
    platform === "win32"
      ? `\\\\.\\pipe\\bot-tavern-core-${createHash("sha256").update(stateDir).digest("hex").slice(0, 12)}`
      : path.join(env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, "bot-tavern") : stateDir, "core.sock");
  return {
    stateDir,
    projectsPath: path.join(stateDir, "projects.json"),
    roomProjectsPath: path.join(stateDir, "room-projects.json"),
    pluginDataDir: path.join(stateDir, "plugin-data"),
    socketPath: env.BOT_TAVERN_CORE_SOCKET || socketDefault,
    keyPath: path.join(stateDir, "core.key"),
    clientsPath: path.join(stateDir, "allowed-clients.json"),
  };
}
