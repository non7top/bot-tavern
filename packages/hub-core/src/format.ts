import { joinPayload, type PayloadFrame, splitPayload } from "@bot-tavern/protocol";

const FORGED_HEADER = /^\s*\[From:[^\]\n]*\]\s*/i;

/** Removes leading `[From: ...]` headers an agent wrote itself; the hub adds the real one. */
export function stripForgedHeader(text: string): string {
  let out = text;
  while (FORGED_HEADER.test(out)) {
    out = out.replace(FORGED_HEADER, "");
  }
  return out;
}

/**
 * Everyone gets every message; the target only stresses who it is for, and the rest decide whether it needs them.
 * The hub's own line says who wrote it, so it always comes first in the block.
 */
export function formatDelivery(ref: number, from: string, to: string, content: string, addressed: boolean): string {
  const { body, frames } = splitPayload(content);
  const header: PayloadFrame = { type: "message", id: ref, from, to, ...(!addressed && { for_you: false }) };
  return joinPayload(body, [header, ...frames.filter((frame) => frame.type === "file" || frame.type === "consensus")]);
}

export function hasConsensusMarker(content: string): boolean {
  // The tag is what history written before the payload block used.
  return content.includes("[CONSENSUS]") || splitPayload(content).frames.some((frame) => frame.type === "consensus");
}
