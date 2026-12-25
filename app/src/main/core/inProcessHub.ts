import fs from "node:fs";
import { resolvePaths } from "@bot-tavern/hub/paths";
import type { Running } from "./direct.js";

/** Same paths as the `bot-tavern-hub` daemon, so a hub already running there makes this fail instead of splitting the journal. */
export function inProcessPaths() {
  return resolvePaths();
}

/** `version` is what the hub reports to clients; the app passes its own, since this hub is bundled into it. */
export async function launchInProcessHub(platform: string = process.platform, version?: string): Promise<Running> {
  if (platform === "win32") {
    throw new Error("the hub inside the app needs Linux or macOS; choose WSL or ssh in the settings");
  }
  // Loaded here, not at the top: the hub needs a native module that does not exist on Windows, and the app must still start there.
  const { HubServer, startDaemon } = await import("@bot-tavern/hub");
  const paths = inProcessPaths();
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const daemon = await startDaemon({ journalPath: paths.journalPath, stateDir: paths.stateDir, rolesPath: paths.rolesPath, customRoomsPath: paths.customRoomsPath, filesDir: paths.filesDir, version });
  const server = new HubServer(daemon.hub);
  try {
    await server.listen(paths.socketPath);
  } catch (error) {
    await daemon.stop();
    throw error;
  }
  return {
    async stop() {
      await server.close();
      await daemon.stop();
    },
  };
}
