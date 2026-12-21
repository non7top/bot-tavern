import type { ConnectionState } from "@bot-tavern/client";
import type { CommandName, EventName } from "@bot-tavern/protocol";
import type { PairInput, Settings } from "./settings.js";

export const IPC = {
  call: "hub:call",
  event: "hub:event",
  state: "hub:state",
  getState: "hub:get-state",
  getSettings: "settings:get",
  setSettings: "settings:set",
  pairHub: "hub:pair",
  getInfo: "app:info",
} as const;

export interface ConnectionStatus {
  state: ConnectionState;
  detail?: string;
  /** The connected hub's version and build, when it reports one. */
  hubVersion?: string;
}

export interface AppInfo {
  version: string;
  /** The commit the app was built from, `dev` when it was not built through `make`. */
  build: string;
  electron: string;
}

/** What the renderer may do: call hub commands, hear events, read and change the endpoint. Nothing else crosses. */
export interface TavernApi {
  call(method: CommandName, params: unknown): Promise<unknown>;
  onEvent(handler: (name: EventName, params: unknown) => void): () => void;
  onState(handler: (status: ConnectionStatus) => void): () => void;
  getState(): Promise<ConnectionStatus>;
  getSettings(): Promise<{ settings: Settings; problem: string | null }>;
  setSettings(settings: Settings): Promise<Settings>;
  /** Pairs with a hub's encrypted port, keeps the result in the keystore, connects, and returns the saved settings. */
  pairHub(input: PairInput): Promise<Settings>;
  getInfo(): Promise<AppInfo>;
}
