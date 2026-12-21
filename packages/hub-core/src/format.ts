const FORGED_HEADER = /^\s*\[From:[^\]\n]*\]\s*/i;

/** Removes leading `[From: ...]` headers an agent wrote itself; the hub adds the real one. */
export function stripForgedHeader(text: string): string {
  let out = text;
  while (FORGED_HEADER.test(out)) {
    out = out.replace(FORGED_HEADER, "");
  }
  return out;
}

/** Everyone gets every message; the target only stresses who it is for, and the rest decide whether it needs them. */
export function formatDelivery(senderHandle: string, target: string, content: string, addressed: boolean): string {
  const line = `[From: ${senderHandle} -> @${target}] ${content}`;
  return addressed ? line : `${line}\n(not addressed to you; reply only if it needs your input)`;
}

export function hasConsensusMarker(content: string): boolean {
  return content.includes("[CONSENSUS]");
}
