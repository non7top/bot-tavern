import type { AppInfo } from "../shared/ipc.js";

export interface AboutLines {
  app: string;
  hub: string;
}

/** The two lines under the connection box: this app's build and the hub it is connected to. */
export function aboutLines(info: AppInfo | null, hubVersion: string | undefined, connected: boolean): AboutLines {
  const app = info ? `app ${info.version} (${info.build})` : "app";
  if (!connected) {
    return { app, hub: "hub not connected" };
  }
  return { app, hub: hubVersion ? `hub ${hubVersion}` : "hub version not reported" };
}

/** Main window title, prefixed with the total unread count when any room has new messages. */
export function windowTitle(info: AppInfo | null, unread: number): string {
  const base = info ? `bot-tavern ${info.version} (${info.build})` : "bot-tavern";
  return unread > 0 ? `(${unread}) ${base}` : base;
}
