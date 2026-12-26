import type { AppInfo, ConnectionStatus } from "../shared/ipc.js";
import { type AppState, isChatConnected, UNASSIGNED } from "./state.js";

export interface AboutLines {
  app: string;
  hub: string;
}

export interface ConnectionView {
  tone: ConnectionStatus["state"];
  label: string;
  detail?: string;
}

/** Summarizes Core plus any downstream chat links so the sidebar does not show "connected" while the hub is unreachable. */
export function connectionView(state: Pick<AppState, "connection" | "chatStates">): ConnectionView {
  if (state.connection.state !== "connected") {
    return { tone: state.connection.state, label: state.connection.state, detail: state.connection.detail };
  }
  const links = Object.values(state.chatStates);
  const offline = links.filter((link) => link.state !== "connected");
  if (offline.length === 0) {
    return { tone: "connected", label: "connected", detail: state.connection.detail };
  }
  const worst = offline.find((link) => link.state === "disconnected") ?? offline[0];
  if (offline.length < links.length && worst) {
    return {
      tone: "connected",
      label: "connected",
      detail: `${worst.machine}: ${worst.state}${worst.detail ? ` (${worst.detail})` : ""}`,
    };
  }
  return {
    tone: worst?.state ?? "disconnected",
    label: `hub ${worst?.state ?? "disconnected"}`,
    detail: worst?.detail ?? state.connection.detail,
  };
}

/** The two lines under the connection box: this app's build and the hub it is connected to. */
export function aboutLines(info: AppInfo | null, hubVersion: string | undefined, connected: boolean): AboutLines {
  const app = info ? `app ${info.version} (${info.build})` : "app";
  if (!connected) {
    return { app, hub: "hub not connected" };
  }
  return { app, hub: hubVersion ? `hub ${hubVersion}` : "hub version not reported" };
}

/** Triggers a room history fetch whenever chat is ready and a room (not Unassigned) is selected, even if live events arrived first. */
export function loadSelectedHistory(
  state: AppState,
  loadHistory: (roomId: string) => Promise<unknown>,
): void {
  if (isChatConnected(state) && state.selected !== null && state.selected !== UNASSIGNED) {
    void loadHistory(state.selected).catch(() => undefined);
  }
}

/** Main window title, prefixed with the total unread count when any room has new messages. */
export function windowTitle(info: AppInfo | null, unread: number): string {
  const base = info ? `bot-tavern ${info.version} (${info.build})` : "bot-tavern";
  return unread > 0 ? `(${unread}) ${base}` : base;
}
