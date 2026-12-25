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
  return replaceOutsideCode(text, FILE_MARKER, ([, path = ""]) => replace(path));
}

const REACTION_MARKER = /\[react:[ \t]*([^\s\]]+)[ \t]+@([^\s\]]+)[ \t]*\]/g;

/** Rewrites every `[react: <emoji> @handle]` outside code with what `replace` returns for it. */
export function replaceReactionMarkers(text: string, replace: (emoji: string, handle: string, marker: string) => string): string {
  return replaceOutsideCode(text, REACTION_MARKER, ([marker, emoji = "", handle = ""]) => replace(emoji, handle.toLowerCase(), marker ?? ""));
}

/** One emoji, joined sequences and skin tones included, and nothing else. */
export function isEmoji(text: string): boolean {
  return text.length <= 16 && /^\p{Extended_Pictographic}(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f)*$/u.test(text);
}

/** Takes every `[ack]` outside code out of a message and says whether there was one. */
export function takeAcks(text: string): { rest: string; acked: boolean } {
  let acked = false;
  const rest = replaceOutsideCode(text, /\[ack\]/gi, () => {
    acked = true;
    return "";
  });
  return { rest: acked ? rest.trim() : text, acked };
}

function replaceOutsideCode(text: string, marker: RegExp, replace: (groups: string[]) => string): string {
  let out = "";
  let last = 0;
  // Masking keeps every offset, so a match in the masked text is cut from the original.
  for (const found of maskCode(text).matchAll(marker)) {
    const end = found.index + found[0].length;
    const original = new RegExp(marker.source, marker.flags.replace("g", "")).exec(text.slice(found.index, end));
    out += text.slice(last, found.index) + replace([...(original ?? found)]);
    last = end;
  }
  return out + text.slice(last);
}
