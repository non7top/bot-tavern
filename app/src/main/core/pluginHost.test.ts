import { describe, expect, it, vi } from "vitest";
import { runAsg } from "../../plugins/asg/run.js";
import type { AsgReply, AsgRequest } from "../../plugins/asg/shared.js";
import { createDefaultPluginHost, PluginHost, PluginHostError, runExternalPlugin } from "./pluginHost.js";

describe("PluginHost", () => {
  it("rejects unregistered plugins, non-string args, and disallowed ops", async () => {
    const host = new PluginHost();
    host.register("demo", ["ping"], async (_op, payload) => ({ pong: payload }));

    await expect(host.invoke(123, "ping", {}, { endpoint: { kind: "local" } })).rejects.toThrow(PluginHostError);
    await expect(host.invoke("other", "ping", {}, { endpoint: { kind: "local" } })).rejects.toThrow("not registered");
    await expect(host.invoke("demo", "exec", {}, { endpoint: { kind: "local" } })).rejects.toThrow("not allowed");
    await expect(host.invoke("demo", "ping", "hi", { endpoint: { kind: "local" } })).resolves.toEqual({ pong: "hi" });
  });

  it("validates asg ops/payloads and keeps network port exclusion", async () => {
    const runSpy = vi.fn(async (endpoint, request: AsgRequest) => runAsg(endpoint, request, async () => ({ stdout: '{"ok":true,"data":{}}', stderr: "", code: 0 })));
    const host = createDefaultPluginHost(runSpy, async () => null);

    await expect(host.invoke("asg", "shell", {}, { endpoint: { kind: "local" } })).rejects.toThrow("not allowed");

    const badQuery = (await host.invoke("asg", "search", { query: 42 }, { endpoint: { kind: "local" } })) as AsgReply;
    expect(badQuery).toEqual({ ok: false, code: "invalid_request", message: "search requires a string query" });

    const badDash = (await host.invoke("asg", "search", { query: "--help" }, { endpoint: { kind: "local" } })) as AsgReply;
    expect(badDash.ok).toBe(false);
    if (!badDash.ok) {
      expect(badDash.code).toBe("invalid_request");
    }

    const networkReply = (await host.invoke(
      "asg",
      "sessions",
      {},
      { endpoint: { kind: "network", host: "example.test", port: 7777, client: "app" } },
    )) as AsgReply;
    expect(networkReply.ok).toBe(false);
    if (!networkReply.ok) {
      expect(networkReply.code).toBe("unavailable");
    }

    const okReply = (await host.invoke(
      "asg",
      "context",
      { sessionId: "ses_v1_abc-123" },
      { endpoint: { kind: "local" } },
    )) as AsgReply;
    expect(okReply.ok).toBe(true);
    expect(runSpy).toHaveBeenCalledWith({ kind: "local" }, { op: "context", sessionId: "ses_v1_abc-123" });
  });

  it("forwards only launcher ops, keeping the machine apart from the arguments", async () => {
    const launch = vi.fn(async () => ({ ok: true }));
    const host = createDefaultPluginHost(vi.fn(), launch);
    const context = { endpoint: { kind: "local" as const } };

    await expect(host.invoke("launcher", "exec", {}, context)).rejects.toThrow("not allowed");
    await host.invoke("launcher", "stop_agent", { name: "bt_claude_00000001", machine: "wsl" }, context);
    expect(launch).toHaveBeenCalledWith("stop_agent", { name: "bt_claude_00000001" }, "wsl");
  });

  it("runs external plugins in a separate process boundary", async () => {
    const result = await runExternalPlugin(
      {
        command: process.execPath,
        args: ["-e", "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{const r=JSON.parse(d);process.stdout.write(JSON.stringify({op:r.op,echo:r.payload}))})"],
      },
      { op: "board", payload: { projectId: "p1" } },
    );
    expect(result).toEqual({ op: "board", echo: { projectId: "p1" } });

    await expect(
      runExternalPlugin(
        { command: process.execPath, args: ["-e", "process.stderr.write('boom');process.exit(1)"] },
        { op: "board", payload: {} },
      ),
    ).rejects.toThrow("boom");
  });
});
