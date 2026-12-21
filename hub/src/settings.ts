import fs from "node:fs";
import path from "node:path";
import type { HubSettings } from "@bot-tavern/protocol";

export const DEFAULT_HUB_SETTINGS: HubSettings = { batchUnaddressed: false };

/** A missing file means the defaults; one that cannot be read or has the wrong shape is an error, not a silent fallback. */
export function loadHubSettings(file: string): HubSettings {
  let saved: unknown;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ...DEFAULT_HUB_SETTINGS };
    }
    throw new Error(`cannot read ${file}: ${(error as Error).message}`);
  }
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) {
    throw new Error(`${file} must hold a JSON object`);
  }
  const { batchUnaddressed = DEFAULT_HUB_SETTINGS.batchUnaddressed } = saved as Partial<HubSettings>;
  if (typeof batchUnaddressed !== "boolean") {
    throw new Error(`${file}: batchUnaddressed must be true or false`);
  }
  return { batchUnaddressed };
}

export function saveHubSettings(file: string, settings: HubSettings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}
