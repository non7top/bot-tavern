import { ALL_HANDLE } from "./types.js";

// Not preceded by a handle character, so "a@b.com" is not a mention.
const MENTION = /(?<![A-Za-z0-9_.@/-])@([A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)/;

const blank = (match: string) => match.replace(/[^\n]/g, " ");

function maskCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, blank).replace(/`[^`\n]*`/g, blank);
}

/** Every handle mentioned outside code, lowercased. */
export function mentionedHandles(text: string): Set<string> {
  return new Set([...maskCode(text).matchAll(new RegExp(MENTION, "g"))].map((found) => (found[1] ?? "").toLowerCase()));
}

export interface Mention {
  target: string;
  explicit: boolean;
}

/** First @mention outside code. It names the target shown; with none, the message is for the whole room. */
export function parseMention(text: string): Mention {
  const found = MENTION.exec(maskCode(text));
  if (found?.[1]) {
    return { target: found[1].toLowerCase(), explicit: true };
  }
  return { target: ALL_HANDLE, explicit: false };
}

const FILE_MARKER = /\[file:[ \t]*(\/[^\]\n]+?)[ \t]*\]/g;

/** Rewrites every `[file: /path]` outside code with what `replace` returns for its path. */
export function replaceFileMarkers(text: string, replace: (path: string) => string): string {
  let out = "";
  let last = 0;
  // Masking keeps every offset, so a match in the masked text is cut from the original.
  for (const found of maskCode(text).matchAll(FILE_MARKER)) {
    const end = found.index + found[0].length;
    const path = text.slice(found.index, end).replace(FILE_MARKER, "$1");
    out += text.slice(last, found.index) + replace(path);
    last = end;
  }
  return out + text.slice(last);
}
