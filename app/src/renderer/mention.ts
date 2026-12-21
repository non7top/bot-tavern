const HANDLE_CHARS = /^[A-Za-z0-9._-]*$/;

/** The `@word` being typed at the caret, if any: where it starts and what has been typed after the @. */
export function mentionAt(text: string, caret: number): { start: number; prefix: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) {
    return null;
  }
  const prefix = before.slice(at + 1);
  const lead = at === 0 ? "" : before[at - 1];
  if (!HANDLE_CHARS.test(prefix) || (lead !== "" && !/\s/.test(lead ?? ""))) {
    return null;
  }
  return { start: at, prefix };
}

/** Peers of the room plus the two reserved targets, narrowed by what was typed. */
export function suggestions(prefix: string, handles: readonly string[], limit = 8): string[] {
  const wanted = prefix.toLowerCase();
  const all = [...handles, "all", "user"];
  return all.filter((h) => h.toLowerCase().startsWith(wanted)).slice(0, limit);
}

/** Puts `@handle ` at the caret, for a click on a name rather than typing. */
export function insertMention(text: string, caret: number, handle: string): { text: string; caret: number } {
  const before = text.slice(0, caret);
  const rest = text.slice(caret);
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  const inserted = `${lead}@${handle}${/^\s/.test(rest) ? "" : " "}`;
  const gap = /^\s/.test(rest) ? 1 : 0;
  return { text: before + inserted + rest, caret: before.length + inserted.length + gap };
}

export function applyCompletion(text: string, caret: number, start: number, handle: string): { text: string; caret: number } {
  const rest = text.slice(caret);
  const gap = /^\s/.test(rest) ? "" : " ";
  const inserted = `@${handle}${gap}`;
  return { text: text.slice(0, start) + inserted + rest, caret: start + inserted.length + (gap ? 0 : 1) };
}
