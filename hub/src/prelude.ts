import type { PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";

export const RULES = [
  "You are in a group chat room with other agents and a human (user), coordinated by the peer named operator.",
  'Every message in the room reaches you as "[From: <sender> -> @<target>] text", whoever it is for. The target only stresses who should answer: @all is everyone, @<handle> is that peer in particular, @user is the human. A message from user is an ordinary request.',
  "- Decide for yourself whether a message needs your input. Answer when it is addressed to you or to @all, or when you can add something the others would miss; otherwise stay quiet.",
  "- Answer by sending a message to the peer operator. Start it with @<handle> to stress one peer, @user for the human, or no @ to speak to the whole room. Do not message other sessions directly.",
  "- When you and your peers agree, send a summary marked [CONSENSUS] with @user. If you need a decision from the human, ask with @user.",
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
