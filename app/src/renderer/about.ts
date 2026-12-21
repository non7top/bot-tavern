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
