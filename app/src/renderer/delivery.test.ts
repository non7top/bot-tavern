import type { ChatMessage } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { deliveryMark, deliveryRows, outboxMark } from "./delivery.js";

const message = (state: ChatMessage["state"], statuses: string[]): ChatMessage =>
  ({
    state,
    deliveries: statuses.map((status, i) => ({ handle: `a${i}`, status, attempts: 1, error: null })),
  }) as unknown as ChatMessage;

describe("deliveryRows", () => {
  const rowsFor = (state: ChatMessage["state"], statuses: string[], muted: string[] = [], target = "all") =>
    deliveryRows(
      { ...message(state, statuses), target },
      statuses.map((_, i) => ({ handle: `a${i}`, muted: muted.includes(`a${i}`) })),
    );

  it("lists each recipient with what happened", () => {
    const rows = rowsFor("routed", ["delivered", "queued"]);
    expect(rows.map((r) => [r.handle, r.outcome])).toEqual([
      ["a0", "received"],
      ["a1", "waiting"],
    ]);
    expect(rows[0]?.reason).toBe("the message was for everyone");
    expect(rows[1]?.reason).toContain("held and sent with its next message");
  });

  it("says when a recipient only got a copy of a message for someone else", () => {
    expect(rowsFor("routed", ["queued"], [], "user")[0]?.reason).toContain("was for @user, it only gets a copy");
    expect(rowsFor("routed", ["delivered"], [], "a0")[0]?.reason).toBe("the message was for it");
  });

  it("gives the error of a failed delivery", () => {
    const failed = { state: "failed", deliveries: [{ handle: "a0", status: "failed", attempts: 2, error: "socket closed" }] } as unknown as ChatMessage;
    expect(deliveryRows(failed, [])[0]).toMatchObject({ outcome: "failed", reason: "socket closed", tone: "bad" });
  });

  it("tells a muted recipient from a paused room", () => {
    expect(rowsFor("held", ["pending"], ["a0"])[0]?.reason).toContain("muted");
    expect(rowsFor("held", ["pending"])[0]?.reason).toContain("paused");
  });
});

describe("deliveryMark", () => {
  it("says sending while the hub has not finished", () => {
    expect(deliveryMark(message("received", []))).toEqual({ text: "sending...", tone: "pending" });
  });

  it("says how many agents got it", () => {
    expect(deliveryMark(message("routed", ["delivered", "delivered"]))).toEqual({ text: "\u2713", tone: "sent", label: "delivered 2 of 2" });
  });

  it("turns into two confirmed ticks once someone has reacted", () => {
    const reacted = { ...message("routed", ["delivered"]), reactions: [{ emoji: "+1", by: ["a0", "user"] }] };
    expect(deliveryMark(reacted)).toEqual({ text: "\u2713\u2713", tone: "confirmed", label: "delivered 1 of 1; +1 a0, user" });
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
