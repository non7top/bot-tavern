import { type ChatMessage, mentionedHandles, type PeerInfo, splitPayload } from "@bot-tavern/protocol";

export interface DeliveryMark {
  text: string;
  tone: "pending" | "ok" | "partial" | "bad" | "sent" | "confirmed";
  /** The words behind a mark that is only a symbol. */
  label?: string;
}

/** What the marker on a message says about whether it reached the agents. Null when there is nothing to say. */
export function deliveryMark(message: ChatMessage): DeliveryMark | null {
  if (message.state === "quarantined" || message.state === "archived") {
    return null;
  }
  if (message.state === "received") {
    return { text: "sending...", tone: "pending" };
  }
  const total = message.deliveries.length;
  if (total === 0) {
    return message.state === "held" ? { text: "held", tone: "partial" } : { text: "no agent to deliver to", tone: "partial" };
  }
  const count = (status: string) => message.deliveries.filter((d) => d.status === status).length;
  const delivered = count("delivered") + count("confirmed");
  const failed = count("failed");
  const queued = count("queued");
  const waiting = total - delivered - failed - queued;
  if (failed > 0) {
    return { text: `failed for ${failed} of ${total}`, tone: "bad" };
  }
  const parts = [`delivered ${delivered} of ${total}`];
  if (queued > 0) {
    parts.push(`${queued} queued`);
  }
  if (waiting > 0) {
    parts.push(`${waiting} held`);
  }
  const words = parts.join(", ");
  if (delivered < total) {
    return { text: words, tone: "partial" };
  }
  // A grey tick: everyone has it. Two blue ones: everyone it was for has confirmed.
  const names = mentionedHandles(splitPayload(message.content).body);
  const meant = message.deliveries.filter((d) => message.target === "all" || message.target === d.handle || names.has(d.handle) || names.has("all"));
  const confirmed = meant.length > 0 && meant.every((d) => d.status === "confirmed");
  return confirmed ? { text: "\u2713\u2713", tone: "confirmed", label: `${words}, confirmed` } : { text: "\u2713", tone: "sent", label: words };
}

export interface DeliveryRow {
  handle: string;
  outcome: string;
  reason: string | null;
  tone: DeliveryMark["tone"];
}

/** One row per recipient for the popup on the marker: who got the message, who did not, and why. */
export function deliveryRows(message: ChatMessage, peers: readonly Pick<PeerInfo, "handle" | "muted">[]): DeliveryRow[] {
  return message.deliveries.map((d) => {
    const addressed = message.target === "all" || message.target === d.handle;
    const scope = addressed
      ? message.target === "all"
        ? "the message was for everyone"
        : "the message was for it"
      : `the message was for @${message.target}, it only gets a copy`;
    switch (d.status) {
      case "confirmed":
        return { handle: d.handle, outcome: "confirmed", reason: scope, tone: "ok" };
      case "delivered":
        return { handle: d.handle, outcome: "received", reason: scope, tone: "ok" };
      case "queued":
        return { handle: d.handle, outcome: "waiting", reason: `${scope}; the copy is held and sent with its next message`, tone: "partial" };
      case "failed":
        return { handle: d.handle, outcome: "failed", reason: d.error ?? "error", tone: "bad" };
      default: {
        const muted = peers.find((p) => p.handle === d.handle)?.muted === true;
        const reason = muted ? "muted, sent when unmuted" : message.state === "held" ? "room paused, sent when it resumes" : "waiting";
        return { handle: d.handle, outcome: "waiting", reason, tone: "partial" };
      }
    }
  });
}

/** The marker on a message the hub has not accepted yet: waiting for the link, on its way, or needing the user's decision. */
export function outboxMark(entry: { error: string | null }, connected: boolean): DeliveryMark {
  if (entry.error !== null) {
    return { text: entry.error, tone: "bad" };
  }
  return connected ? { text: "sending...", tone: "pending" } : { text: "queued, sends when the hub is back", tone: "pending" };
}
