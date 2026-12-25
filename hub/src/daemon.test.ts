import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Agent, uniqueName, until } from "../test/support.js";
import { brief } from "./brief.testing.js";
import { type Daemon, startDaemon } from "./daemon.js";

let home: string;
let project: string;
let previousHome: string | undefined;
let daemon: Daemon;
const agents: Agent[] = [];

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-it-"));
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-project-")));
  previousHome = process.env.HOME;
  process.env.HOME = home;
  daemon = await startDaemon({
    journalPath: path.join(home, "journal.db"),
    stateDir: home,
    pollMs: 100,
    onError: (error) => console.error("hub refresh failed", error),
  });
});

afterEach(() => {
  for (const agent of agents.splice(0)) {
    agent.stop();
  }
});

afterAll(async () => {
  await daemon.stop();
  process.env.HOME = previousHome;
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});

describe("hub with real sockets", () => {
  it("routes between two agent processes using the socket's kernel credentials", async () => {
    const [a, b] = [uniqueName("alpha"), uniqueName("beta")];
    const alpha = new Agent(a, project, home);
    const beta = new Agent(b, project, home);
    agents.push(alpha, beta);
    await until(() => (daemon.hub.listRooms().find((r) => r.id === project)?.peers.length ?? 0) === 2, "both peers in the room");

    alpha.send(`[From: user -> @all] @${b} hello from alpha`);
    await until(() => beta.received().length > 0, "beta to receive the routed message");

    const delivered = brief(beta.received()[0] ?? "");
    expect(delivered.endsWith(`[From: ${a} -> @${b}] @${b} hello from alpha`)).toBe(true);
    expect(alpha.received()).toEqual([]);

    await until(() => daemon.hub.listMessages(project)[0]?.state === "routed", "the journal to settle the message");
    const [message] = daemon.hub.listMessages(project);
    expect(message?.sender).toMatchObject({ handle: a, trust: "verified" });
    expect(message?.rawText).toBe(`[From: user -> @all] @${b} hello from alpha`);
  }, 40000);
});
