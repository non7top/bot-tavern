import type { ChatMessage } from "@bot-tavern/protocol";

export interface DeliveryMark {
  text: string;
  tone: "pending" | "ok" | "partial" | "bad";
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
  const delivered = count("delivered");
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
  return { text: parts.join(", "), tone: delivered === total ? "ok" : "partial" };
}

/** The marker on a message the hub has not accepted yet: waiting for the link, on its way, or needing the user's decision. */
export function outboxMark(entry: { error: string | null }, connected: boolean): DeliveryMark {
  if (entry.error !== null) {
    return { text: entry.error, tone: "bad" };
  }
  return connected ? { text: "sending...", tone: "pending" } : { text: "queued, sends when the hub is back", tone: "pending" };
}
