import type { Transport } from "@bot-tavern/hub-core";
import type { PeerInfo } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { PreludeTransport, RULES } from "./prelude.js";

const peer = { handle: "alpha", name: "alpha", sessionId: "id-1", pid: 1, cwd: "/work/project", agent: "claude" } as PeerInfo;

class Recorder implements Transport {
  sent: string[] = [];
  async send(_peer: PeerInfo, text: string): Promise<void> {
    this.sent.push(text);
  }
}

describe("room rules", () => {
  it("tell an agent that a wide call usually gets a short reply, not silence", () => {
    expect(RULES).toContain("A wide call (@all, a greeting, a roll call, a question to the room) often calls for a short reply or a status check");
  });

  it("come with the first delivery to a session only", async () => {
    const inner = new Recorder();
    const transport = new PreludeTransport(inner);
    await transport.send(peer, "[From: user -> @all] hello");
    await transport.send(peer, "[From: user -> @all] again");
    expect(inner.sent[0]).toContain(RULES);
    expect(inner.sent[0]).toContain("[From: user -> @all] hello");
    expect(inner.sent[1]).toBe("[From: user -> @all] again");
  });
});
