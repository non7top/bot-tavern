import type { ChatMessage } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { deliveryMark, outboxMark } from "./delivery.js";

const message = (state: ChatMessage["state"], statuses: string[]): ChatMessage =>
  ({
    state,
    deliveries: statuses.map((status, i) => ({ handle: `a${i}`, status, attempts: 1, error: null })),
  }) as unknown as ChatMessage;

describe("deliveryMark", () => {
  it("says sending while the hub has not finished", () => {
    expect(deliveryMark(message("received", []))).toEqual({ text: "sending...", tone: "pending" });
  });

  it("says how many agents got it", () => {
    expect(deliveryMark(message("routed", ["delivered", "delivered"]))).toEqual({ text: "delivered 2 of 2", tone: "ok" });
  });

  it("counts queued, held and failed deliveries", () => {
    expect(deliveryMark(message("routed", ["delivered", "queued"]))).toEqual({ text: "delivered 1 of 2, 1 queued", tone: "partial" });
    expect(deliveryMark(message("held", ["delivered", "pending"]))).toEqual({ text: "delivered 1 of 2, 1 held", tone: "partial" });
    expect(deliveryMark(message("failed", ["delivered", "failed"]))).toEqual({ text: "failed for 1 of 2", tone: "bad" });
  });

  it("has a word for a room with nobody in it and for a held message", () => {
    expect(deliveryMark(message("routed", []))?.text).toBe("no agent to deliver to");
    expect(deliveryMark(message("held", []))?.text).toBe("held");
  });

  it("marks an unaccepted message as queued, sending or needing a decision", () => {
    expect(outboxMark({ error: null }, false)).toEqual({ text: "queued, sends when the hub is back", tone: "pending" });
    expect(outboxMark({ error: null }, true)).toEqual({ text: "sending...", tone: "pending" });
    expect(outboxMark({ error: "not confirmed (x)" }, true)).toEqual({ text: "not confirmed (x)", tone: "bad" });
  });

  it("stays quiet for messages that were never routed", () => {
    expect(deliveryMark(message("quarantined", []))).toBeNull();
    expect(deliveryMark(message("archived", ["delivered"]))).toBeNull();
  });
});
