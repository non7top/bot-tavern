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

/** One emoji, joined sequences and skin tones included, and nothing else. */
export function isEmoji(text: string): boolean {
  return text.length <= 16 && /^\p{Extended_Pictographic}(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f)*$/u.test(text);
}
