import os from "node:os";
import path from "node:path";

export interface HubPaths {
  stateDir: string;
  journalPath: string;
  logPath: string;
  pidPath: string;
  socketPath: string;
  /** The hub's Noise static key and the list of allowed client keys, both mode 0600. */
  keyPath: string;
  clientsPath: string;
  /** Default role text per agent label, edited through the hub. */
  rolesPath: string;
  /** The rooms the user made and who was invited to them. */
  customRoomsPath: string;
  /** Files dropped into a chat, one folder per room. */
  filesDir: string;
}

/** State lives under XDG_STATE_HOME; the socket under XDG_RUNTIME_DIR when there is one, else beside the state. */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): HubPaths {
  const stateDir = env.BOT_TAVERN_STATE_DIR || path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), "bot-tavern");
  const runtime = env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, "bot-tavern") : stateDir;
  return {
    stateDir,
    journalPath: path.join(stateDir, "journal.db"),
    logPath: path.join(stateDir, "hub.log"),
    pidPath: path.join(stateDir, "hub.pid"),
    socketPath: env.BOT_TAVERN_SOCKET || path.join(runtime, "hub.sock"),
    keyPath: path.join(stateDir, "hub.key"),
    clientsPath: path.join(stateDir, "allowed-clients.json"),
    rolesPath: path.join(stateDir, "roles.json"),
    customRoomsPath: path.join(stateDir, "rooms.json"),
    filesDir: path.join(home, ".local", "bot-tavern", "cache"),
  };
}
