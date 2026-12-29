import {
  ALL_HANDLE,
  type ChatMessage,
  mentionedHandles,
  type PeerInfo,
  parseMention,
  splitPayload,
  type Sender,
  USER_HANDLE,
} from "@bot-tavern/protocol";
import { formatDelivery, stripForgedHeader } from "./format.js";
import type { Journal } from "./journal.js";
import type { RoomState } from "./room.js";

export interface Transport {
  send(peer: PeerInfo, text: string): Promise<void>;
  /** Keeps a message for the peer's next delivery instead of waking it; `sent` runs once it has gone out with that delivery. */
  defer?(peer: PeerInfo, text: string, sent: () => void): void;
}

export interface RouterEvents {
  created?(message: ChatMessage): void;
  updated?(message: ChatMessage): void;
  paused?(roomId: string): void;
}

export interface Inbound {
  sender: Sender;
  peerPid: number | null;
  text: string;
  /** What to route instead of the text, which stays in the journal as received. */
  content?: string;
  /** Nothing but reactions, a receipt or board changes: journaled like any message, but shown to and sent to nobody. */
  silent?: "reaction" | "receipt" | "card";
  /** Called with the id as soon as the journal has the message, before any delivery. */
  journaled?: (id: string) => void;
}

const PAUSED_NOTE = "room paused";
const MUTED_NOTE = "recipient muted";

export class Router {
  constructor(
    private readonly journal: Journal,
    private readonly transport: Transport,
    private readonly events: RouterEvents = {},
    private readonly clock: () => number = Date.now,
    /** When on, a message aimed at someone else rides with the peer's next delivery instead of waking it. */
    private readonly batchUnaddressed: () => boolean = () => false,
  ) {}

  /** Journals the message first; every outcome after that is a state change on the journal row. */
  async handle(room: RoomState | null, inbound: Inbound): Promise<ChatMessage> {
    const content = inbound.content ?? stripForgedHeader(inbound.text);
    const id = this.journal.append({
      roomId: room?.id ?? "",
      sender: inbound.sender,
      peerPid: inbound.peerPid,
      target: parseMention(splitPayload(content).body).target,
      rawText: inbound.text,
      content,
      receivedAt: this.clock(),
    });
    inbound.journaled?.(id);
    if (!room || inbound.sender.trust !== "verified") {
      this.journal.setState(id, "quarantined", "sender not verified");
      return this.announce(id, "created");
    }
    if (inbound.silent) {
      this.journal.setState(id, inbound.silent);
      return this.mustGet(id);
    }
    return this.route(id, room);
  }

  /** The user vouches for a quarantined message: it gets a sender and room, then takes the normal path. */
  async release(id: string, room: RoomState, sender: Sender): Promise<ChatMessage> {
    const message = this.mustGet(id);
    if (message.state !== "quarantined") {
      return message;
    }
    this.journal.assign(id, room.id, { ...sender, trust: "verified" });
    return this.route(id, room, "updated");
  }

  archive(id: string): ChatMessage {
    this.journal.setState(id, "archived", this.journal.note(id));
    return this.announce(id, "updated");
  }

  /** Retries pending and failed deliveries, for example after an unmute, a resume or a peer coming back. */
  async redeliver(id: string, room: RoomState): Promise<ChatMessage> {
    const message = this.mustGet(id);
    if (message.state !== "held" && message.state !== "failed") {
      return message;
    }
    const prior = this.journal.note(id);
    let pausedNow = false;
    if (prior === PAUSED_NOTE) {
      if (!room.consumeTurn()) {
        return message;
      }
      pausedNow = room.paused;
    }
    const called = this.calledIn(room, message, false);
    const todo = message.deliveries.filter((d) => d.status !== "delivered" && d.status !== "confirmed" && d.status !== "queued");
    await Promise.all(
      todo.map(async (d) => {
        const peer = room.peers.get(d.handle);
        if (peer) {
          await this.deliver(id, peer, message, called);
        }
      }),
    );
    this.settle(id, prior === PAUSED_NOTE ? null : prior);
    const result = this.announce(id, "updated");
    if (pausedNow) {
      this.events.paused?.(room.id);
    }
    return result;
  }

  private async route(id: string, room: RoomState, announceAs: "created" | "updated" = "created"): Promise<ChatMessage> {
    const message = this.mustGet(id);
    const sender = message.sender;
    const fromUser = isUser(sender);
    const mention = parseMention(splitPayload(message.content).body);

    const isPeer = (handle: string) => handle !== sender.handle && room.peers.has(handle);
    let target = mention.target;
    let note: string | null = null;
    if (fromUser && !mention.explicit && room.defaultResponder && isPeer(room.defaultResponder)) {
      target = room.defaultResponder;
    }
    if (target !== ALL_HANDLE && target !== USER_HANDLE && !isPeer(target)) {
      note = `unknown handle @${target}`;
      target = ALL_HANDLE;
    }
    this.journal.setTarget(id, target);

    if (fromUser) {
      room.noteUserMessage();
    }
    const agentToAgent = !fromUser && (target === ALL_HANDLE || isPeer(target));
    const recipients = [...room.peers.values()].filter((p) => p.handle !== sender.handle);

    if (agentToAgent && room.paused) {
      for (const peer of recipients) {
        this.journal.setDelivery(id, peer.handle, "pending");
      }
      this.journal.setState(id, "held", PAUSED_NOTE);
      return this.announce(id, announceAs);
    }

    let pausedNow = false;
    if (agentToAgent) {
      room.consumeTurn();
      pausedNow = room.paused;
    }
    const called = this.calledIn(room, message, !agentToAgent);
    pausedNow ||= !agentToAgent && !fromUser && called.size > 0 && room.paused;
    const routed = this.mustGet(id);
    // Shown at once; the deliveries below can take a while, and the update after them carries the outcome.
    if (announceAs === "created") {
      this.announce(id, "created");
    }
    await Promise.all(recipients.map((peer) => this.deliver(id, peer, routed, called)));
    this.settle(id, note);
    const result = this.announce(id, "updated");
    if (pausedNow) {
      this.events.paused?.(room.id);
    }
    return result;
  }

  /**
   * The agents a message calls on by name, wherever the mention stands. An agent writing to the user spends a turn
   * to call one, so that cannot get round the loop guard: with no turn left they stay bystanders.
   */
  private calledIn(room: RoomState, message: ChatMessage, costsTurn: boolean): ReadonlySet<string> {
    const names = mentionedHandles(splitPayload(message.content).body);
    const peers = [...room.peers.keys()].filter((handle) => handle !== message.sender.handle);
    const called = names.has(ALL_HANDLE) ? peers : peers.filter((handle) => names.has(handle));
    if (costsTurn && !isUser(message.sender) && called.length > 0 && !room.consumeTurn()) {
      return new Set();
    }
    return new Set(called);
  }

  private async deliver(id: string, peer: PeerInfo, message: ChatMessage, called: ReadonlySet<string>): Promise<void> {
    const addressed = message.target === ALL_HANDLE || message.target === peer.handle || called.has(peer.handle);
    const text = formatDelivery(message.ref ?? 0, message.sender.handle, message.target, message.content, addressed);
    if (peer.muted) {
      this.journal.setDelivery(id, peer.handle, "pending");
      return;
    }
    if (!addressed && this.batchUnaddressed() && this.transport.defer) {
      this.journal.setDelivery(id, peer.handle, "queued");
      this.transport.defer(peer, text, () => this.journal.setDelivery(id, peer.handle, "delivered", null, this.clock()));
      return;
    }
    try {
      await this.transport.send(peer, text);
      this.journal.setDelivery(id, peer.handle, "delivered", null, this.clock());
    } catch (error) {
      this.journal.setDelivery(id, peer.handle, "failed", error instanceof Error ? error.message : String(error), this.clock());
    }
  }

  private settle(id: string, note: string | null): void {
    const deliveries = this.journal.deliveries(id);
    if (deliveries.some((d) => d.status === "failed")) {
      this.journal.setState(id, "failed", note);
    } else if (deliveries.some((d) => d.status === "pending")) {
      this.journal.setState(id, "held", note ?? MUTED_NOTE);
    } else {
      this.journal.setState(id, "routed", note);
    }
  }

  private announce(id: string, kind: "created" | "updated"): ChatMessage {
    const message = this.mustGet(id);
    this.events[kind]?.(message);
    return message;
  }

  private mustGet(id: string): ChatMessage {
    const message = this.journal.get(id);
    if (!message) {
      throw new Error(`journal has no message ${id}`);
    }
    return message;
  }
}

function isUser(sender: Sender): boolean {
  return sender.handle === USER_HANDLE && sender.trust === "verified";
}
