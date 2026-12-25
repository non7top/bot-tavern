import type { ComponentType } from "react";
import { AsgPanel } from "./asg/Panel.js";

/** An optional part of the app with its own entry in the sidebar. Plugins ship with the app; none is loaded from disk. */
export interface Plugin {
  id: string;
  title: string;
  description: string;
  Panel: ComponentType;
}

export const PLUGINS: readonly Plugin[] = [
  {
    id: "asg",
    title: "Session search",
    description: "Search past agent sessions. Needs agent-session-grep installed where the agents run.",
    Panel: AsgPanel,
  },
];

const KEY = "bot-tavern.plugins";

export function loadEnabled(storage: Pick<Storage, "getItem">): string[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
    return PLUGINS.filter((p) => Array.isArray(saved) && saved.includes(p.id)).map((p) => p.id);
  } catch {
    return [];
  }
}

export const saveEnabled = (storage: Pick<Storage, "setItem">, ids: readonly string[]) => storage.setItem(KEY, JSON.stringify(ids));
