import fs from "node:fs";
import { HubServer, resolvePaths, startDaemon } from "@bot-tavern/hub";
import type { Running } from "./direct.js";

/** Same paths as the `bot-tavern-hub` daemon, so a hub already running there makes this fail instead of splitting the journal. */
export function inProcessPaths() {
  return resolvePaths();
}

export async function launchInProcessHub(): Promise<Running> {
  const paths = inProcessPaths();
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const daemon = await startDaemon({ journalPath: paths.journalPath, stateDir: paths.stateDir });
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
