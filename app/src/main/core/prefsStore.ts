import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PREFS, parsePrefs, type Prefs } from "../../shared/prefs.js";

export interface LoadedPrefs {
  prefs: Prefs;
  /** Why the file was ignored; the defaults are used and the file is left alone for the user to fix. */
  problem: string | null;
}

export function loadPrefs(file: string): LoadedPrefs {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { prefs: DEFAULT_PREFS, problem: null };
    }
    return { prefs: DEFAULT_PREFS, problem: `cannot read ${file}: ${(error as Error).message}` };
  }
  try {
    return { prefs: parsePrefs(JSON.parse(text)), problem: null };
  } catch (error) {
    return { prefs: DEFAULT_PREFS, problem: `${file}: ${(error as Error).message}` };
  }
}

export function savePrefs(file: string, prefs: Prefs): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(prefs, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
