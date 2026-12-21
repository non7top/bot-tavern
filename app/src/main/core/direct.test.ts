import { createIdentity, type Endpoint } from "@bot-tavern/client";
import { describe, expect, it } from "vitest";
import { connectTo, DirectHost } from "./direct.js";

function setup(failLaunch = false) {
  const log: string[] = [];
  const host = new DirectHost(async () => {
    if (failLaunch) {
      throw new Error("operator is already running");
    }
    log.push("start");
    return { stop: async () => void log.push("stop") };
  });
  const service = { connect: (endpoint: Endpoint) => void log.push(`connect ${endpoint.kind}`) };
  return { host, service, log };
}

describe("connectTo", () => {
  it("starts the in-app hub before connecting to its socket", async () => {
    const { host, service, log } = setup();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    expect(log).toEqual(["start", "connect socket"]);
  });

  it("starts the hub once however often it is selected", async () => {
    const { host, service, log } = setup();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    expect(log.filter((entry) => entry === "start")).toHaveLength(1);
  });

  it("stops the in-app hub when another endpoint is chosen", async () => {
    const { host, service, log } = setup();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    await connectTo({ kind: "ssh", host: "build-host" }, host, service, "/tmp/hub.sock");
    expect(log).toEqual(["start", "connect socket", "stop", "connect spawn"]);
  });

  it("does not touch the connection when the hub cannot start", async () => {
    const { host, service, log } = setup(true);
    await expect(connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock")).rejects.toThrow("already running");
    expect(log).toEqual([]);
  });

  it("keeps the in-app hub and the connection when a network hub is not trusted yet", async () => {
    const { host, service, log } = setup();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    const network = { kind: "network", host: "192.0.2.10", port: 7777, client: "bot-tavern-app" } as const;
    await expect(connectTo(network, host, service, "/tmp/hub.sock", () => undefined)).rejects.toThrow("not trusted yet");
    expect(log).toEqual(["start", "connect socket"]);
  });

  it("connects to a trusted network hub over the encrypted transport", async () => {
    const { host, service, log } = setup();
    const network = { kind: "network", host: "192.0.2.10", port: 7777, client: "bot-tavern-app" } as const;
    await connectTo(network, host, service, "/tmp/hub.sock", () => ({ hubKey: "a2V5", identity: createIdentity().identity }));
    expect(log).toEqual(["connect noise"]);
  });

  it("can start again after being released", async () => {
    const { host, service, log } = setup();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    await host.release();
    await connectTo({ kind: "direct" }, host, service, "/tmp/hub.sock");
    expect(log.filter((entry) => entry === "start")).toHaveLength(2);
  });
});
