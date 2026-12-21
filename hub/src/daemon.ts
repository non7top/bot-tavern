import { HUB_PEER_NAME } from "@bot-tavern/protocol";
import { ClaudeClient } from "claude-chatter";
import { ChatterTransport, scanSessions } from "./chatter.js";
import { Hub } from "./hub.js";
import { DEFAULT_AGENT_ROLES, loadAgentRoles, saveAgentRoles } from "./roles.js";
import { loadRules, saveRules } from "./rules.js";
import { loadHubSettings, saveHubSettings } from "./settings.js";

export interface DaemonOptions {
  journalPath: string;
  /** Becomes the hub's own project path; the hub never joins a room, this only labels its descriptor. */
  stateDir: string;
  /** Where the per-agent default roles are kept; without it the built-in defaults apply and changes are not saved. */
  rolesPath?: string;
  /** Where the user's own room rules are kept; without it the built-in rules apply and changes are not saved. */
  rulesPath?: string;
  /** Where the hub-wide delivery options are kept; without it they stay at their defaults and changes are not saved. */
  settingsPath?: string;
  /** Reported to clients as the hub's version. */
  version?: string;
  pollMs?: number;
  onError?: (error: unknown) => void;
}

export interface Daemon {
  hub: Hub;
  stop(): Promise<void>;
}

/** Registers as the peer `operator`, listens for agent messages and keeps the room list current. */
export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
  const onError = options.onError ?? (() => undefined);
  const { rolesPath, rulesPath, settingsPath } = options;
  let hub!: Hub;
  const client = new ClaudeClient({
    session_name: HUB_PEER_NAME,
    project_path: options.stateDir,
    enable_storage: false,
    on_inbound_message: (event) =>
      hub.onInbound({
        claimedSender: typeof event.claimed_sender === "string" ? event.claimed_sender : null,
        peerPid: event.peer_pid,
        text: String(event.content),
      }),
  });
  // Built before the listener starts, so no inbound frame can arrive without a hub to journal it.
  hub = new Hub({
    journalPath: options.journalPath,
    selfPid: process.pid,
    version: options.version,
    scan: () => scanSessions(client.sessions_dir),
    transport: new ChatterTransport(client),
    agentRoles: rolesPath ? loadAgentRoles(rolesPath) : { ...DEFAULT_AGENT_ROLES },
    saveAgentRoles: rolesPath ? (roles) => saveAgentRoles(rolesPath, roles) : undefined,
    rules: rulesPath ? loadRules(rulesPath) : null,
    saveRules: rulesPath ? (rules) => saveRules(rulesPath, rules) : undefined,
    settings: settingsPath ? loadHubSettings(settingsPath) : undefined,
    saveSettings: settingsPath ? (settings) => saveHubSettings(settingsPath, settings) : undefined,
  });

  client.register_session_descriptor(HUB_PEER_NAME, "bg");
  const listener = client.start_bridge_listener();
  await hub.refresh();
  const timer = setInterval(() => void hub.refresh().catch(onError), options.pollMs ?? 2000);

  return {
    hub,
    async stop() {
      clearInterval(timer);
      await client.stop_bridge_listener();
      await listener;
      client.cleanup_session_descriptor();
      client.cleanup_socket();
      hub.close();
    },
  };
}
