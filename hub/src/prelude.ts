import { joinPayload, mixedProjects, type PayloadFrame, type PeerInfo, splitPayload } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";

export const DEFAULT_RULES = [
  "You are in a group chat room with other agents and a human (user), coordinated by the peer named operator.",
  'Every message in the room reaches you, whoever it is for. It ends in a payload block whose "message" line says who wrote it ("from") and who should answer ("to"): all is everyone, a handle is that peer in particular, user is the human. "for_you": false marks a copy that needs your input only if you have something to add. A message from user is an ordinary request.',
  "- Decide for yourself whether a message needs your input. Answer when it is addressed to you, or when you can add something the others would miss; otherwise stay quiet.",
  "- A wide call (@all, a greeting, a roll call, a question to the room) often calls for a short reply or a status check from each of you, even when you have nothing to add.",
  "- Answer by sending a message to the peer operator. Start it with @<handle> to stress one peer, @user for the human, or no @ to speak to the whole room. Do not message other sessions directly.",
  '- When you and your peers agree, send @user a summary with %tavern {"type":"consensus"} in its block. If you need a decision from the human, ask with @user.',
  "- One agent in the room leads: it splits the work, settles disagreements and reports to the user. At the start it is the agent whose handle sorts first alphanumerically. Someone joining later does not change that, however their handle sorts, unless they give a reason they fit better and the leader or the user agrees. If you join a room already at work, ask who leads. If the leader leaves, the next handle in order takes over.",
].join("\n");

/** Added after the user's own rules too: without it no agent knows how to hand over a file. */
export const FILE_RULE = '- To hand the human a file (5 MB at most), put %tavern {"type":"file","path":"/absolute/path"} in the block of your message. The hub keeps a copy they can save.';

export const PROTOCOL_RULE = [
  '- A payload block is the end of a message: a blank line, then a line that is exactly "-- " (two hyphens and a space), then one "%tavern {json}" line per item. A message that is only a block starts at the "-- " line. The hub acts on yours and shows the rest as chat.',
  '- A reply confirms you got a message. When one is for you and you have nothing to say yet, send only the block with %tavern {"type":"ack","ids":[<id>]} instead of "ok" or "on it".',
  '- When you agree with a point or support it and have nothing new to add, do not restate it: send only the block with %tavern {"type":"react","id":<id>,"emoji":"\u{1F44D}"}. Use any emoji, for fun too. It wakes nobody.',
  '- The project has a task board. A message marked "[card <id>]" is one of its cards: report on it with %tavern {"type":"card","card":"<id>","column":"in_progress"} (columns: todo, in_progress, review, done; "title" and "notes" replace the card\'s). Leave "card" out and give a "title" to add one.',
].join("\n");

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
  private readonly pending = new Map<string, PayloadFrame[]>();

  /** Queues a room update for a session. A session not yet introduced gets the current roster instead. */
  note(sessionId: string, frame: PayloadFrame): void {
    this.pending.set(sessionId, [...(this.pending.get(sessionId) ?? []), frame].slice(-MAX_PENDING_NOTES));
  }

  /** Unlike room updates, a session not yet introduced still needs these: the roster does not replace them. */
  private readonly remarks = new Map<string, PayloadFrame[]>();

  /** Queues a frame for a session's next delivery without waking it. */
  remark(sessionId: string, frame: PayloadFrame): void {
    this.remarks.set(sessionId, [...(this.remarks.get(sessionId) ?? []), frame].slice(-MAX_PENDING_NOTES));
  }

  /** Messages that were not for a session, kept for its next delivery. */
  private readonly deferred = new Map<string, Deferred[]>();

  /** Keeps a message that is not for this peer until something is. A full queue wakes the peer with what it holds. */
  defer(peer: PeerInfo, text: string, sent: () => void): void {
    const queue = this.deferred.get(peer.sessionId) ?? [];
    queue.push({ text, sent });
    this.deferred.set(peer.sessionId, queue);
    if (queue.length >= MAX_DEFERRED) {
      this.send(peer, "").catch(() => undefined);
    }
  }

  /** The last delivery started for each session. */
  private readonly sending = new Map<string, Promise<void>>();

  /** One at a time per session, so a later message cannot overtake an earlier one or repeat the introduction. */
  send(peer: PeerInfo, text: string): Promise<void> {
    const turn = (this.sending.get(peer.sessionId) ?? Promise.resolve()).catch(() => undefined).then(() => this.transmit(peer, text));
    this.sending.set(peer.sessionId, turn);
    return turn;
  }

  /** Sends what is waiting for a session now, before it changes rooms. A failed send stays queued. */
  async flush(peer: PeerInfo): Promise<void> {
    if (this.deferred.has(peer.sessionId) && !peer.muted) {
      await this.send(peer, "").catch(() => undefined);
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
    const { body: said, frames } = splitPayload(text);
    const last = joinPayload(said, [...frames, ...(first ? [] : notes), ...remarks]);
    let body: string;
    if (first) {
      const members = this.roster(peer);
      const roster = members.length > 0 ? `\n${formatRoster(peer, members)}` : "";
      const role = peer.rolePrompt ? `\nYour role: ${peer.rolePrompt}` : "";
      body = `${this.rules()}${this.extra ? `\n${this.extra}` : ""}${roster}${role}\n\n${earlier}${last}`;
    } else {
      body = `${earlier}${last}`;
    }
    try {
      await this.inner.send(peer, last === "" ? body.trimEnd() : body);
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
