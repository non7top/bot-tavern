import { mixedProjects, type PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";

export const DEFAULT_RULES = [
  "You are in a group chat room with other agents and a human (user), coordinated by the peer named operator.",
  'Every message in the room reaches you as "[From: <sender> -> @<target>] text", whoever it is for. The target only stresses who should answer: @all is everyone, @<handle> is that peer in particular, @user is the human. A message from user is an ordinary request.',
  "- Decide for yourself whether a message needs your input. Answer when it is addressed to you, or when you can add something the others would miss; otherwise stay quiet.",
  "- A wide call (@all, a greeting, a roll call, a question to the room) often calls for a short reply or a status check from each of you, even when you have nothing to add.",
  "- Answer by sending a message to the peer operator. Start it with @<handle> to stress one peer, @user for the human, or no @ to speak to the whole room. Do not message other sessions directly.",
  "- When you and your peers agree, send a summary marked [CONSENSUS] with @user. If you need a decision from the human, ask with @user.",
].join("\n");

/** Added after the user's own rules too: without it no agent knows how to hand over a file. */
export const FILE_RULE = "- To hand the human a file, write [file: /absolute/path] in your message (5 MB at most). The hub keeps a copy they can save.";

export const ACK_RULE =
  "- A reply confirms you got a message. When one is for you and you have nothing to say yet, send just [ack]: no 'ok' or 'on it' message.";

export const REACT_RULE =
  "- When you agree with a point or support it and have nothing new to add, do not restate it: send just [react: \u{1F44D} @<sender>]. It marks their latest message and wakes nobody. The same goes for thanks. Use any emoji, for fun too.";

const MAX_PENDING_NOTES = 20;
const MAX_DEFERRED = 50;

interface Deferred {
  text: string;
  sent: () => void;
}

/** Who is in the room and what each one is for, so an agent can tell whether a question is its to answer. */
export function formatRoster(self: PeerInfo, members: readonly PeerInfo[]): string {
  const mixed = mixedProjects(members);
  const lines = members.map((member) => {
    const you = member.handle === self.handle ? " (you)" : "";
    const role = member.rolePrompt ? `: ${member.rolePrompt}` : "";
    const project = mixed ? `, project ${member.project}` : "";
    return `- @${member.handle}${you}, ${member.agent}${project}${role}`;
  });
  return `Room members:\n${lines.join("\n")}`;
}

/** Puts the room rules, the room roster and the peer's own role in front of the first delivery to each session. */
export class PreludeTransport implements Transport {
  private readonly introduced = new Set<string>();

  constructor(
    private readonly inner: Transport,
    private readonly roster: (peer: PeerInfo) => readonly PeerInfo[] = () => [],
    private readonly rules: () => string = () => DEFAULT_RULES,
    /** A rule the hub adds whatever the rules say. */
    private readonly extra = "",
  ) {}

  /** Room changes a session has not heard about yet; they ride on its next delivery instead of waking it. */
  private readonly pending = new Map<string, string[]>();

  /** Queues a one-line room update for a session. A session not yet introduced gets the current roster instead. */
  note(sessionId: string, line: string): void {
    const lines = this.pending.get(sessionId) ?? [];
    lines.push(line);
    this.pending.set(sessionId, lines.slice(-MAX_PENDING_NOTES));
  }

  /** Unlike room updates, a session not yet introduced still needs these: the roster does not replace them. */
  private readonly remarks = new Map<string, string[]>();

  /** Queues a line for a session's next delivery without waking it. */
  remark(sessionId: string, line: string): void {
    this.remarks.set(sessionId, [...(this.remarks.get(sessionId) ?? []), line].slice(-MAX_PENDING_NOTES));
  }

  /** Messages that were not for a session, kept for its next delivery. */
  private readonly deferred = new Map<string, Deferred[]>();

  /** Keeps a message that is not for this peer until something is. A full queue wakes the peer with what it holds. */
  defer(peer: PeerInfo, text: string, sent: () => void): void {
    const queue = this.deferred.get(peer.sessionId) ?? [];
    queue.push({ text, sent });
    this.deferred.set(peer.sessionId, queue);
    if (queue.length >= MAX_DEFERRED) {
      this.transmit(peer, "").catch(() => undefined);
    }
  }

  async send(peer: PeerInfo, text: string): Promise<void> {
    await this.transmit(peer, text);
  }

  /** Sends what is waiting for a session now, before it changes rooms. A failed send stays queued. */
  async flush(peer: PeerInfo): Promise<void> {
    if (this.deferred.has(peer.sessionId) && !peer.muted) {
      await this.transmit(peer, "").catch(() => undefined);
    }
  }

  private async transmit(peer: PeerInfo, text: string): Promise<void> {
    const notes = this.pending.get(peer.sessionId) ?? [];
    this.pending.delete(peer.sessionId);
    const remarks = this.remarks.get(peer.sessionId) ?? [];
    this.remarks.delete(peer.sessionId);
    const batch = this.deferred.get(peer.sessionId) ?? [];
    this.deferred.delete(peer.sessionId);
    const earlier = batch.length > 0 ? `Earlier in the room, not addressed to you:\n${batch.map((entry) => entry.text).join("\n")}\n\n` : "";
    const first = !this.introduced.has(peer.sessionId);
    let body: string;
    if (first) {
      const members = this.roster(peer);
      const roster = members.length > 0 ? `\n${formatRoster(peer, members)}` : "";
      const role = peer.rolePrompt ? `\nYour role: ${peer.rolePrompt}` : "";
      body = `${this.rules()}${this.extra ? `\n${this.extra}` : ""}${roster}${role}\n\n${remarks.map((line) => `${line}\n`).join("")}${earlier}${text}`;
    } else {
      body = `${[...notes, ...remarks].map((line) => `${line}\n`).join("")}${earlier}${text}`;
    }
    try {
      await this.inner.send(peer, text === "" ? body.trimEnd() : body);
    } catch (error) {
      this.deferred.set(peer.sessionId, [...batch, ...(this.deferred.get(peer.sessionId) ?? [])]);
      this.remarks.set(peer.sessionId, [...remarks, ...(this.remarks.get(peer.sessionId) ?? [])]);
      throw error;
    }
    this.introduced.add(peer.sessionId);
    for (const entry of batch) {
      entry.sent();
    }
  }

  /** Every session hears the rules again with its next delivery, after they changed. */
  forgetAll(): void {
    this.introduced.clear();
  }

  /** The next delivery to this session repeats the rules, for example after its role prompt changed. */
  forget(sessionId: string): void {
    this.introduced.delete(sessionId);
  }
}
