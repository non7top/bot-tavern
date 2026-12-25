import type { Transport } from "@bot-tavern/hub-core";
import type { PeerInfo } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, formatRoster, PreludeTransport } from "./prelude.js";

const peer = { handle: "alpha", name: "alpha", sessionId: "id-1", pid: 1, cwd: "/work/project", agent: "claude" } as PeerInfo;

class Recorder implements Transport {
  sent: string[] = [];
  async send(_peer: PeerInfo, text: string): Promise<void> {
    this.sent.push(text);
  }
}

describe("deferred messages", () => {
  const first = (inner: Recorder) => new PreludeTransport(inner);

  it("ride with the next delivery, oldest first, and are marked sent afterwards", async () => {
    const inner = new Recorder();
    const transport = first(inner);
    await transport.send(peer, "[From: user -> @all] hello");
    const sent: string[] = [];
    transport.defer(peer, "[From: beta -> @user] one", () => sent.push("one"));
    transport.defer(peer, "[From: beta -> @user] two", () => sent.push("two"));
    expect(inner.sent).toHaveLength(1);
    expect(sent).toEqual([]);
    await transport.send(peer, "[From: user -> @alpha] your turn");
    expect(inner.sent[1]).toBe(
      "Earlier in the room, not addressed to you:\n[From: beta -> @user] one\n[From: beta -> @user] two\n\n[From: user -> @alpha] your turn",
    );
    expect(sent).toEqual(["one", "two"]);
    await transport.send(peer, "[From: user -> @alpha] again");
    expect(inner.sent[2]).toBe("[From: user -> @alpha] again");
  });

  it("come after the rules when the peer has not been introduced yet", async () => {
    const inner = new Recorder();
    const transport = first(inner);
    transport.defer(peer, "[From: beta -> @user] early", () => undefined);
    await transport.send(peer, "[From: user -> @alpha] start");
    expect(inner.sent[0]).toContain(DEFAULT_RULES);
    expect(inner.sent[0]?.indexOf("early")).toBeGreaterThan(inner.sent[0]?.indexOf(DEFAULT_RULES) ?? 0);
    expect(inner.sent[0]?.endsWith("[From: user -> @alpha] start")).toBe(true);
  });

  it("stay queued when the delivery fails, and go out with the next one", async () => {
    let fail = true;
    const inner: Transport = {
      async send(_peer, text) {
        if (fail) {
          throw new Error("socket gone");
        }
        sentTexts.push(text);
      },
    };
    const sentTexts: string[] = [];
    const transport = new PreludeTransport(inner);
    const sent: string[] = [];
    transport.defer(peer, "[From: beta -> @user] kept", () => sent.push("kept"));
    await expect(transport.send(peer, "[From: user -> @alpha] one")).rejects.toThrow("socket gone");
    expect(sent).toEqual([]);
    fail = false;
    await transport.send(peer, "[From: user -> @alpha] two");
    expect(sentTexts[0]).toContain("[From: beta -> @user] kept");
    expect(sent).toEqual(["kept"]);
  });

  it("wake the peer on their own when too many pile up", async () => {
    const inner = new Recorder();
    const transport = first(inner);
    for (let n = 0; n < 50; n++) {
      transport.defer(peer, `[From: beta -> @user] m${n}`, () => undefined);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inner.sent).toHaveLength(1);
    expect(inner.sent[0]).toContain("m0");
    expect(inner.sent[0]).toContain("m49");
  });
});

describe("roster", () => {
  const member = (handle: string, project: string) => ({ ...peer, handle, project, rolePrompt: "" });

  it("names projects only when the members work in different ones", () => {
    expect(formatRoster(member("alpha", "web"), [member("alpha", "web"), member("beta", "web")])).not.toContain("project");
    expect(formatRoster(member("alpha", "web"), [member("alpha", "web"), member("beta", "api")])).toContain("- @beta, claude, project api");
  });
});

describe("room rules", () => {
  it("tell an agent that a wide call usually gets a short reply, not silence", () => {
    expect(DEFAULT_RULES).toContain("A wide call (@all, a greeting, a roll call, a question to the room) often calls for a short reply or a status check");
  });

  it("come with the first delivery to a session only", async () => {
    const inner = new Recorder();
    const transport = new PreludeTransport(inner);
    await transport.send(peer, "[From: user -> @all] hello");
    await transport.send(peer, "[From: user -> @all] again");
    expect(inner.sent[0]).toContain(DEFAULT_RULES);
    expect(inner.sent[0]).toContain("[From: user -> @all] hello");
    expect(inner.sent[1]).toBe("[From: user -> @all] again");
  });
});
