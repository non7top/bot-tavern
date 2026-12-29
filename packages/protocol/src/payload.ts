import { type CardChange, isCardChange } from "./board.js";

/** The email signature line, trailing space included. */
export const PAYLOAD_SEPARATOR = "-- ";
const PREFIX = "%tavern ";

export type PayloadFrame =
  | { type: "message"; id: number; from: string; to: string; for_you?: boolean }
  | { type: "ack"; ids: number[] }
  | { type: "react"; id: number; emoji: string }
  | { type: "file"; path: string; error?: string }
  | { type: "consensus" }
  | ({ type: "card" } & CardChange)
  | { type: "reaction"; id: number; by: string; emoji: string }
  | { type: "room"; event: "joined" | "left" | "renamed"; who: string; was?: string; agent?: string; project?: string; role?: string }
  | { type: "notice"; text: string };

/** What an agent may write; every other type is the hub's, and is dropped from what an agent sends. */
export const AGENT_FRAMES: ReadonlySet<PayloadFrame["type"]> = new Set(["ack", "react", "file", "consensus", "card"]);

const isId = (value: unknown) => Number.isInteger(value);

function parseFrame(line: string): PayloadFrame | null {
  if (!line.startsWith(PREFIX)) {
    return null;
  }
  try {
    const frame = JSON.parse(line.slice(PREFIX.length)) as Record<string, unknown>;
    const valid =
      (frame.type === "message" && isId(frame.id) && typeof frame.from === "string" && typeof frame.to === "string") ||
      (frame.type === "ack" && Array.isArray(frame.ids) && frame.ids.every(isId)) ||
      (frame.type === "react" && isId(frame.id) && typeof frame.emoji === "string") ||
      (frame.type === "file" && typeof frame.path === "string") ||
      frame.type === "consensus" ||
      (frame.type === "card" && isCardChange(frame)) ||
      (frame.type === "reaction" && isId(frame.id) && typeof frame.by === "string" && typeof frame.emoji === "string") ||
      (frame.type === "room" && typeof frame.who === "string" && typeof frame.event === "string") ||
      (frame.type === "notice" && typeof frame.text === "string");
    return valid ? (frame as unknown as PayloadFrame) : null;
  } catch {
    return null;
  }
}

/**
 * Splits a message into its text and the payload block at its end: a blank line, the separator, then only
 * `%tavern` lines. A block that does not fit that exactly is text.
 */
export function splitPayload(content: string): { body: string; frames: PayloadFrame[] } {
  const lines = content.split("\n").map((line) => line.replace(/\r$/, ""));
  // Some messaging tools strip the trailing space; the strict rest of the block keeps a plain "--" from matching.
  const at = Math.max(lines.lastIndexOf(PAYLOAD_SEPARATOR), lines.lastIndexOf(PAYLOAD_SEPARATOR.trimEnd()));
  const plain = { body: content, frames: [] };
  if (at < 0 || (at > 0 && lines[at - 1]?.trim() !== "")) {
    return plain;
  }
  const rest = lines.slice(at + 1).filter((line) => line.trim() !== "");
  const frames = rest.map(parseFrame).filter((frame) => frame !== null);
  if (frames.length === 0 || frames.length !== rest.length) {
    return plain;
  }
  return { body: lines.slice(0, at).join("\n").trimEnd(), frames };
}

export function formatFrame(frame: PayloadFrame): string {
  return `${PREFIX}${JSON.stringify(frame)}`;
}

export function joinPayload(body: string, frames: readonly PayloadFrame[]): string {
  if (frames.length === 0) {
    return body;
  }
  const block = [PAYLOAD_SEPARATOR, ...frames.map(formatFrame)].join("\n");
  return body === "" ? block : `${body}\n\n${block}`;
}
