import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { LineSplitter, PROTOCOL_VERSION } from "@bot-tavern/protocol";
import { clientKeyId, connectClient, createIdentity, fetchHubKey } from "@bot-tavern/secure";
import { afterEach, describe, expect, it } from "vitest";
import { Core } from "./core.js";
import { ERR_CONFLICT, ERR_METHOD, ERR_UNAVAILABLE } from "./errors.js";
import { createDefaultHostRunner } from "./hostRunner.js";
import { CoreInProcessClient, CoreServer, InProcessRpcError } from "./server.js";

const cleanups: Array<() => Promise<void> | void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-srv-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

function rpcOverSocket(socket: net.Socket): {
  call(method: string, params?: unknown): Promise<unknown>;
  events: Array<{ method: string; params: unknown }>;
} {
  let nextId = 1;
  const splitter = new LineSplitter();
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const events: Array<{ method: string; params: unknown }> = [];
  socket.on("data", (chunk: Buffer) => {
    for (const line of splitter.push(chunk)) {
      const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { code: number; message: string }; method?: string; params?: unknown };
      if (typeof msg.id === "number") {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          entry?.reject(new InProcessRpcError(msg.error.code, msg.error.message));
        } else {
          entry?.resolve(msg.result);
        }
      } else if (typeof msg.method === "string") {
        events.push({ method: msg.method, params: msg.params });
      }
    }
  });
  return {
    events,
    call: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
  };
}

describe("CoreServer transports", () => {
  it("serves projects and plugin data over local socket and stdio", async () => {
    const dir = tempDir();
    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
      version: "1.2.3",
    });
    const server = new CoreServer(core);
    const socketPath = path.join(dir, "core.sock");
    await server.listenSocket(socketPath);
    cleanups.push(() => server.close());

    const socket = net.connect(socketPath);
    cleanups.push(() => {
      socket.destroy();
    });
    await new Promise<void>((resolve) => socket.once("connect", resolve));
    const rpc = rpcOverSocket(socket);

    const auth = (await rpc.call("authenticate", { token: "", protocol: PROTOCOL_VERSION })) as {
      hubName: string;
      hubVersion: string;
      capabilities: Record<string, boolean>;
    };
    expect(auth.hubName).toBe("core");
    expect(auth.hubVersion).toBe("1.2.3");
    expect(auth.capabilities).toEqual({
      projects: true,
      pluginData: true,
      chat: false,
      hostRunner: false,
      launcher: false,
    });

    const { project } = (await rpc.call("add_project", { path: "/srv/app", title: "App" })) as {
      project: { id: string; title: string };
    };
    expect(project.title).toBe("App");

    try {
      await rpc.call("list_rooms", {});
      throw new Error("expected unavailable");
    } catch (error) {
      expect((error as InProcessRpcError).code).toBe(ERR_UNAVAILABLE);
    }

    // Stdio stream bridge sees the persisted project immediately.
    const input = new PassThrough();
    const output = new PassThrough();
    const stopStreams = server.attachStreams(input, output);
    cleanups.push(stopStreams);

    const lines: string[] = [];
    const splitter = new LineSplitter();
    output.on("data", (chunk: Buffer) => {
      lines.push(...splitter.push(chunk));
    });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "list_projects", params: {} })}\n`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const reply = lines.map((l) => JSON.parse(l) as { id?: number; result?: { projects: Array<{ id: string }> } }).find((m) => m.id === 1);
    expect(reply?.result?.projects.map((p) => p.id)).toEqual([project.id]);
  });

  it("serves allowed clients over encrypted Noise NK and restricts admin commands to local peers", async () => {
    const dir = tempDir();
    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
    });
    const server = new CoreServer(core);
    const socketPath = path.join(dir, "core.sock");
    await server.listenSocket(socketPath);
    const netInfo = await server.listenNetwork({
      host: "127.0.0.1",
      port: 0,
      keyPath: path.join(dir, "core.key"),
      clientsPath: path.join(dir, "clients.json"),
    });
    cleanups.push(() => server.close());

    const { identity } = createIdentity();
    const id = clientKeyId(identity.publicKey);

    // Allow client over local socket admin command.
    const localSocket = net.connect(socketPath);
    cleanups.push(() => {
      localSocket.destroy();
    });
    await new Promise<void>((resolve) => localSocket.once("connect", resolve));
    const adminRpc = rpcOverSocket(localSocket);
    await adminRpc.call("allow_client", { id, name: "test-app" });

    const hubKey = await fetchHubKey({ host: "127.0.0.1", port: netInfo.port, keyId: netInfo.keyId });
    const parsed: Array<{ id?: number; result?: { project?: { path: string } }; error?: { code: number } }> = [];
    let notify = () => {};
    let closing = false;
    let closeReason: string | null = null;
    const channel = await connectClient(
      {
        host: "127.0.0.1",
        port: netInfo.port,
        hubKey,
        identity,
        name: "test-app",
      },
      {
        onLine: (line) => {
          parsed.push(JSON.parse(line) as (typeof parsed)[number]);
          notify();
        },
        onClose: (reason) => {
          if (!closing) {
            closeReason = reason;
            notify();
          }
        },
      },
    );
    cleanups.push(() => {
      closing = true;
      channel.close();
    });

    const waitForIds = new Promise<void>((resolve, reject) => {
      notify = () => {
        if (closeReason !== null) {
          reject(new Error(`unexpected close: ${closeReason}`));
        } else if (parsed.some((m) => m.id === 1) && parsed.some((m) => m.id === 2)) {
          resolve();
        }
      };
      notify();
    });
    channel.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "add_project", params: { path: "/srv/net", machine: "linux" } }));
    channel.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "list_clients", params: {} }));
    await waitForIds;

    expect(parsed.find((m) => m.id === 1)?.result?.project?.path).toBe("/srv/net");
    expect(parsed.find((m) => m.id === 2)?.error?.code).toBe(ERR_METHOD);
  });

  it("supports the identical contract through CoreInProcessClient", async () => {
    const dir = tempDir();
    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
      version: "0.20.0",
    });
    const client = new CoreInProcessClient(core);
    cleanups.push(() => client.stop());

    const snapshots: unknown[] = [];
    const pluginUpdates: unknown[] = [];
    client.on("projects_snapshot", (p) => snapshots.push(p.projects));
    client.on("plugin_data_updated", (p) => pluginUpdates.push(p.entry));

    await client.start();
    expect(client.hubVersion).toBe("0.20.0");
    expect(client.capabilities?.projects).toBe(true);

    const { project } = await client.call("add_project", { path: "C:\\work\\demo", title: "Demo", machine: "local" });
    const { entry } = await client.call("set_plugin_data", {
      pluginId: "kanban",
      projectId: project.id,
      data: { cards: [] },
      expectedRevision: 0,
    });
    expect(entry.revision).toBe(1);

    try {
      await client.call("set_plugin_data", {
        pluginId: "kanban",
        projectId: project.id,
        data: { cards: [1] },
        expectedRevision: 0,
      });
      throw new Error("expected conflict");
    } catch (error) {
      expect((error as InProcessRpcError).code).toBe(ERR_CONFLICT);
    }

    await client.call("remove_project", { projectId: project.id });
    const { projects } = await client.call("list_projects", {});
    expect(projects).toEqual([]);
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(pluginUpdates).toHaveLength(1);
  });

  it("advertises hostRunner capability and handles host_invoke over RPC", async () => {
    const hostRunner = createDefaultHostRunner({
      targets: { wsl: { kind: "wsl", distro: "ubuntu" } },
      exec: async () => ({
        stdout: '{"ok":true,"data":{"hits":[{"id":"s1"}]},"page":{"next_cursor":null},"warnings":[]}',
        stderr: "",
        code: 0,
      }),
    });
    const core = new Core({ hostRunner });
    const client = new CoreInProcessClient(core);
    cleanups.push(() => client.stop());

    await client.start();
    expect(client.capabilities?.hostRunner).toBe(true);

    const { result } = await client.call("host_invoke", {
      pluginId: "asg",
      op: "search",
      payload: { query: "test" },
    });
    expect(result).toEqual({
      ok: true,
      data: { hits: [{ id: "s1" }] },
      nextCursor: null,
      warnings: [],
    });
  });
});
