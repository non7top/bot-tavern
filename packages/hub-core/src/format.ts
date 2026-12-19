const FORGED_HEADER = /^\s*\[From:[^\]\n]*\]\s*/i;

/** Removes leading `[From: ...]` headers an agent wrote itself; the hub adds the real one. */
export function stripForgedHeader(text: string): string {
  let out = text;
  while (FORGED_HEADER.test(out)) {
    out = out.replace(FORGED_HEADER, "");
  }
  return out;
}

export function formatDelivery(senderHandle: string, target: string, content: string, expectReply: boolean): string {
  const line = `[From: ${senderHandle} -> @${target}] ${content}`;
  return expectReply ? line : `${line}\n(shared context only, no reply expected from you)`;
}

export function hasConsensusMarker(content: string): boolean {
  return content.includes("[CONSENSUS]");
}
