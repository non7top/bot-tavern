import { ALL_HANDLE, USER_HANDLE } from "./types.js";

// Not preceded by a handle character, so "a@b.com" is not a mention.
const MENTION = /(?<![A-Za-z0-9_.@/-])@([A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)/;

const blank = (match: string) => match.replace(/[^\n]/g, " ");

function maskCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, blank).replace(/`[^`\n]*`/g, blank);
}

export interface Mention {
  target: string;
  explicit: boolean;
}

/** First @mention outside code. No mention: the user addresses everyone, an agent addresses the user. */
export function parseMention(text: string, fromUser: boolean): Mention {
  const found = MENTION.exec(maskCode(text));
  if (found?.[1]) {
    return { target: found[1].toLowerCase(), explicit: true };
  }
  return { target: fromUser ? ALL_HANDLE : USER_HANDLE, explicit: false };
}
