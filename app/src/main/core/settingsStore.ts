import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SETTINGS, parseSettings, type Settings } from "../../shared/settings.js";

export interface Loaded {
  settings: Settings;
  /** Why the file was ignored; the defaults are used and the file is left alone for the user to fix. */
  problem: string | null;
}

export function loadSettings(file: string): Loaded {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { settings: DEFAULT_SETTINGS, problem: null };
    }
    return { settings: DEFAULT_SETTINGS, problem: `cannot read ${file}: ${(error as Error).message}` };
  }
  try {
    return { settings: parseSettings(JSON.parse(text)), problem: null };
  } catch (error) {
    return { settings: DEFAULT_SETTINGS, problem: `${file}: ${(error as Error).message}` };
  }
}

export function saveSettings(file: string, settings: Settings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
