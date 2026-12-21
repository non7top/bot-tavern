import fs from "node:fs";
import path from "node:path";

export const MAX_RULES_LENGTH = 8000;

/** The saved custom rules, or null when there are none (no file, or a blank one). */
export function loadRules(file: string): string | null {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw new Error(`cannot read ${file}: ${(error as Error).message}`);
  }
  const rules = text.trim();
  return rules === "" ? null : rules;
}

/** Null removes the file, which puts the built-in rules back. Writes through a temp file so a crash never leaves half a file. */
export function saveRules(file: string, rules: string | null): void {
  if (rules === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${rules}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}
