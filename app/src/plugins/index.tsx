import type {
  CommandMap,
  CommandName,
  PluginDataEntry,
  Project,
  Room,
  ServerCapabilities,
} from "@bot-tavern/protocol";
import { GLOBAL_PROJECT_ID } from "@bot-tavern/protocol";
import type { ComponentType } from "react";
import type { Store } from "../renderer/store.js";
import { AsgPanel } from "./asg/Panel.js";
import { ChatsPanel } from "./chats/Panel.js";
import { KanbanPanel } from "./kanban/Panel.js";
import { LauncherPanel } from "./launcher/Panel.js";

export type PluginScope = "project" | "global";
export type ContextPeer = Room["peers"][number];

export interface PluginDataAccess {
  get: (projectId?: string) => PluginDataEntry | null;
  load: (projectId?: string) => Promise<PluginDataEntry | null>;
  save: (data: unknown, expectedRevision?: number, projectId?: string) => Promise<PluginDataEntry>;
}

export interface PluginContext {
  project: Project | null;
  rooms: Room[];
  peers: ContextPeer[];
  pluginData: PluginDataAccess;
  capabilities: ServerCapabilities;
  openPlugin: (pluginId: string) => void;
  invokeHost: <T = unknown>(op: string, payload?: unknown) => Promise<T>;
  call: <M extends CommandName>(method: M, params: CommandMap[M]["params"]) => Promise<CommandMap[M]["result"]>;
}

export interface PluginPanelProps {
  context?: PluginContext;
}

/** An optional part of the app with its own entry in the sidebar. Plugins ship with the app; none is loaded from disk. */
export interface Plugin {
  id: string;
  title: string;
  description: string;
  scope: PluginScope;
  defaultEnabled: boolean;
  Panel: ComponentType<PluginPanelProps>;
}

export const PLUGINS: readonly Plugin[] = [
  {
    id: "chats",
    title: "Chats",
    description: "Chat rooms, direct agent @mentions, delivery receipts, and attachments.",
    scope: "project",
    defaultEnabled: true,
    Panel: ChatsPanel,
  },
  {
    id: "asg",
    title: "Session search",
    description: "Search past agent sessions. Needs agent-session-grep installed where the agents run.",
    scope: "project",
    defaultEnabled: false,
    Panel: AsgPanel,
  },
  {
    id: "launcher",
    title: "Agents",
    description: "Start, watch and stop coding agents in a project. Needs tmux where the agents run.",
    scope: "project",
    defaultEnabled: false,
    Panel: LauncherPanel,
  },
  {
    id: "kanban",
    title: "Board",
    description: "A task board per project, with cards you can send to the chat.",
    scope: "project",
    defaultEnabled: false,
    Panel: KanbanPanel,
  },
];

export interface CreatePluginContextOptions {
  plugin: Pick<Plugin, "id" | "scope">;
  store: Store;
  invokeHost: (pluginId: string, op: string, payload?: unknown) => Promise<unknown>;
  openPlugin: (pluginId: string) => void;
}

export function createPluginContext({ plugin, store, invokeHost, openPlugin }: CreatePluginContextOptions): PluginContext {
  const state = store.getState();
  const project = plugin.scope === "project" ? (state.projects.find((p) => p.id === state.selectedProjectId) ?? null) : null;
  const rooms = project ? state.rooms.filter((r) => r.projectId === project.id) : state.rooms;
  const peersByKey = new Map<string, ContextPeer>();
  for (const room of rooms) {
    for (const peer of room.peers) {
      const key = peer.sessionId || `${room.id}:${peer.handle}`;
      if (!peersByKey.has(key)) {
        peersByKey.set(key, peer);
      }
    }
  }
  const defaultProjectId = project?.id ?? GLOBAL_PROJECT_ID;
  return {
    project,
    rooms,
    peers: [...peersByKey.values()],
    pluginData: {
      get: (projectId = defaultProjectId) => store.getState().pluginData[plugin.id]?.[projectId] ?? null,
      load: (projectId = defaultProjectId) => store.loadPluginData(plugin.id, projectId),
      save: (data, expectedRevision, projectId = defaultProjectId) =>
        store.savePluginData(plugin.id, projectId, data, expectedRevision),
    },
    capabilities: state.capabilities,
    openPlugin,
    invokeHost: <T = unknown>(op: string, payload?: unknown) => invokeHost(plugin.id, op, payload) as Promise<T>,
    call: (method, params) => store.call(method, params),
  };
}

const KEY = "bot-tavern.plugins";
const KNOWN_KEY = "bot-tavern.plugins.known";

export function loadEnabled(storage: Pick<Storage, "getItem">): string[] {
  const defaults = PLUGINS.filter((p) => p.defaultEnabled).map((p) => p.id);
  const raw = storage.getItem(KEY);
  if (raw === null) {
    return defaults;
  }
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) {
      return defaults;
    }
    const knownRaw = storage.getItem(KNOWN_KEY);
    let known = new Set<string>();
    if (knownRaw !== null) {
      try {
        const parsedKnown: unknown = JSON.parse(knownRaw);
        if (Array.isArray(parsedKnown)) {
          known = new Set(parsedKnown.filter((id): id is string => typeof id === "string"));
        }
      } catch {
        // damaged known set falls back to enabling new default plugins
      }
    }
    return PLUGINS.filter((p) => saved.includes(p.id) || (p.defaultEnabled && !known.has(p.id))).map((p) => p.id);
  } catch {
    return defaults;
  }
}

export const saveEnabled = (storage: Pick<Storage, "setItem">, ids: readonly string[]) => {
  storage.setItem(KEY, JSON.stringify(ids));
  storage.setItem(KNOWN_KEY, JSON.stringify(PLUGINS.map((p) => p.id)));
};
