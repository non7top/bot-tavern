import type { PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";

export const RULES = [
  "You are in a group chat room with other agents and a human (user), coordinated by the peer named operator.",
  'Messages reach you as "[From: <sender> -> @<target>] text". A message from user is an ordinary request: do the work and answer it.',
  "- Answer by sending a message to the peer operator. Start it with @<handle> to talk to a peer; with no @ it goes to the user. Do not message other sessions directly.",
  "- A message addressed to you or to @all needs your answer. One addressed to someone else is context: stay quiet unless you can add something they would miss.",
  "- When you and your peers agree, send a summary marked [CONSENSUS] to the user. If you need a decision from the human, ask the user.",
].join("\n");

/** Puts the room rules (and the peer's role prompt) in front of the first delivery to each session. */
export class PreludeTransport implements Transport {
  private readonly introduced = new Set<string>();

  constructor(private readonly inner: Transport) {}

  async send(peer: PeerInfo, text: string): Promise<void> {
    if (this.introduced.has(peer.sessionId)) {
      await this.inner.send(peer, text);
      return;
    }
    const role = peer.rolePrompt ? `\nYour role: ${peer.rolePrompt}\n` : "\n";
    await this.inner.send(peer, `${RULES}${role}\n${text}`);
    this.introduced.add(peer.sessionId);
  }

  /** The next delivery to this session repeats the rules, for example after its role prompt changed. */
  forget(sessionId: string): void {
    this.introduced.delete(sessionId);
  }
}
