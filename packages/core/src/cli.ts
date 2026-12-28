#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { LineSplitter } from "@bot-tavern/protocol";
import { keyId, loadOrCreateKeyPair } from "@bot-tavern/secure";
import { ChatPool } from "./chatPool.js";
import { Core } from "./core.js";
import { createDefaultHostRunner } from "./hostRunner.js";
import { type CorePaths, resolveCorePaths } from "./paths.js";
import { CoreServer } from "./server.js";
import { CORE_VERSION } from "./version.js";

const USAGE = `usage: bot-tavern-core <command> [--socket PATH] [--state-dir DIR] [--chat-socket PATH] [--no-chat] [--allow-spawn [--allow-network-spawn]]

  run [--listen HOST:PORT]   start Core on the local socket; with --listen, also on an encrypted network port
  stdio | attach             bridge JSON-RPC on stdin/stdout (attaches to a running Core on the state dir, or starts one)
  version                    print Core's version and build
  id                         print the Core key id a client types to trust this server
  allow KEYID [NAME]         let the client with that key id connect to the network port (Core must run with --listen)
  clients                    list the allowed client keys
  revoke KEYID               remove a client key and drop its connections

  --allow-spawn              let local clients start and stop agents (tmux) in registered projects
  --allow-network-spawn      with --allow-spawn, let clients on the network port do so too
`;

interface Parsed {
  command: string | undefined;
  positional: string[];
  paths: CorePaths;
  listen: { host: string; port: number } | null;
  chatSocket?: string;
  noChat: boolean;
  spawn: "off" | "local" | "network";
}

function parseListen(raw: string): { host: string; port: number } {
  const sep = raw.lastIndexOf(":");
  if (sep <= 0 || sep === raw.length - 1) {
    throw new Error(`expected HOST:PORT, got ${raw}`);
  }
  const host = raw.slice(0, sep);
  const port = Number(raw.slice(sep + 1));
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid port in ${raw}`);
  }
  return { host, port };
}

function parse(argv: string[]): Parsed {
  const [command, ...rest] = argv;
  const env = { ...process.env };
  const positional: string[] = [];
  let listen: Parsed["listen"] = null;
  let chatSocket: string | undefined;
  let noChat = false;
  let allowSpawn = false;
  let allowNetworkSpawn = false;
  for (let i = 0; i < rest.length; i++) {
    const option = rest[i] as string;
    if (!option.startsWith("--")) {
      positional.push(option);
      continue;
    }
    if (option === "--no-chat") {
      noChat = true;
      continue;
    }
    if (option === "--allow-spawn") {
      allowSpawn = true;
      continue;
    }
    if (option === "--allow-network-spawn") {
      allowNetworkSpawn = true;
      continue;
    }
    const value = rest[++i];
    if (!value) {
      throw new Error(`${option} needs a value`);
    }
    if (option === "--socket") {
      env.BOT_TAVERN_CORE_SOCKET = value;
    } else if (option === "--state-dir") {
      env.BOT_TAVERN_CORE_STATE_DIR = value;
    } else if (option === "--listen") {
      listen = parseListen(value);
    } else if (option === "--chat-socket") {
      chatSocket = value;
    } else {
      throw new Error(`unknown option ${option}`);
    }
  }
  if (allowNetworkSpawn && !allowSpawn) {
    throw new Error("--allow-network-spawn needs --allow-spawn");
  }
  const spawn = allowNetworkSpawn ? "network" : allowSpawn ? "local" : "off";
  return { command, positional, paths: resolveCorePaths(env), listen, chatSocket, noChat, spawn };
}

function createCoreRuntime(paths: CorePaths, options: Pick<Parsed, "chatSocket" | "noChat" | "spawn">) {
  const core = new Core({
    projectsPath: paths.projectsPath,
    pluginDataDir: paths.pluginDataDir,
    version: CORE_VERSION,
    hostRunner: createDefaultHostRunner({ targets: { local: { kind: "local" } } }),
    spawn: options.spawn,
  });
  let chatPool: ChatPool | null = null;
  if (!options.noChat) {
    const chatSock = options.chatSocket ?? process.env.BOT_TAVERN_SOCKET;
    const endpoint = chatSock
      ? { kind: "socket" as const, path: chatSock }
      : { kind: "spawn" as const, command: "npx", args: ["--yes", "bot-tavern-hub", "attach"] };
    chatPool = new ChatPool(core, {
      roomProjectsPath: paths.roomProjectsPath,
      onError: (machine, error) =>
        console.error(`chat (${machine}) error: ${error instanceof Error ? error.message : String(error)}`),
    });
    void chatPool.add({ machine: "local", endpoint }).catch((error: unknown) => {
      console.error(`chat connect failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  return { core, chatPool };
}

function tryConnectSocket(socketPath: string): Promise<net.Socket | null> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => resolve(socket));
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") {
        resolve(null);
      } else {
        reject(error);
      }
    });
  });
}

function adminCall(socketPath: string, method: string, params: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    const splitter = new LineSplitter();
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
    });
    socket.on("data", (chunk: Buffer) => {
      for (const line of splitter.push(chunk)) {
        const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { code?: number; message?: string } };
        if (msg.id !== 1) {
          continue;
        }
        socket.end();
        if (msg.error) {
          reject(new Error(msg.error.message ?? `admin call failed (${msg.error.code ?? -1})`));
        } else {
          resolve(msg.result);
        }
        return;
      }
    });
  });
}

async function runDaemon(paths: CorePaths, parsed: Parsed): Promise<void> {
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const { core, chatPool } = createCoreRuntime(paths, parsed);
  const server = new CoreServer(core);
  try {
    await server.listenSocket(paths.socketPath);
    if (parsed.listen) {
      const netInfo = await server.listenNetwork({
        ...parsed.listen,
        keyPath: paths.keyPath,
        clientsPath: paths.clientsPath,
        onUnknownClient: (id, name, address) =>
          console.error(`client ${id}${name ? ` (${name})` : ""} from ${address} wants to connect: run bot-tavern-core allow ${id}`),
      });
      console.log(`core listening on ${parsed.listen.host}:${netInfo.port} (encrypted), key id ${netInfo.keyId}`);
    } else {
      console.log("no network port: add --listen HOST:PORT to accept encrypted connections from other machines");
    }
  } catch (error) {
    await chatPool?.stop();
    await server.close();
    throw error;
  }
  const pidPath = path.join(paths.stateDir, "core.pid");
  fs.writeFileSync(pidPath, `${process.pid}\n`, { mode: 0o600 });
  console.log(`core listening on ${paths.socketPath}`);

  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  fs.rmSync(pidPath, { force: true });
  await chatPool?.stop();
  await server.close();
}

async function runStdio(paths: CorePaths, parsed: Parsed): Promise<void> {
  // Attach to an already-running Core on this state dir instead of starting a second Core over the same files.
  const existing = await tryConnectSocket(paths.socketPath);
  if (existing) {
    if (parsed.spawn !== "off") {
      process.stderr.write("a Core is already running: its own spawn flags apply, not these\n");
    }
    process.stdout.once("error", () => existing.destroy());
    process.stdin.pipe(existing);
    existing.pipe(process.stdout, { end: false });
    await new Promise<void>((resolve) => {
      existing.once("close", resolve);
      process.stdin.once("end", () => existing.end());
    });
    return;
  }

  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const { core, chatPool } = createCoreRuntime(paths, parsed);
  const server = new CoreServer(core);
  await server.listenSocket(paths.socketPath);
  try {
    await new Promise<void>((resolve) => {
      let stdinClosed = false;
      const detach = server.attachStreams(process.stdin, process.stdout, true);
      const cleanup = () => {
        process.stdin.off("end", onStdinDone);
        process.stdin.off("close", onStdinDone);
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
      };
      const onSignal = () => {
        detach();
        cleanup();
        resolve();
      };
      // Keep the shared socket alive until attached peer clients also disconnect.
      const onStdinDone = () => {
        if (stdinClosed) {
          return;
        }
        stdinClosed = true;
        detach();
        void server.waitIdle().then(() => {
          cleanup();
          resolve();
        });
      };
      process.stdin.once("end", onStdinDone);
      process.stdin.once("close", onStdinDone);
      process.once("SIGINT", onSignal);
      process.once("SIGTERM", onSignal);
    });
  } finally {
    await chatPool?.stop();
    await server.close();
  }
}

const needKey = (positional: string[], command: string): string => {
  const value = positional[0];
  if (!value || positional.length > 1) {
    throw new Error(`usage: bot-tavern-core ${command} KEYID`);
  }
  return value;
};

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "version" || argv[0] === "--version") {
    console.log(`bot-tavern-core ${CORE_VERSION}`);
    return;
  }
  const parsed = parse(argv);
  const { command, positional, paths } = parsed;
  if (command === "run") {
    await runDaemon(paths, parsed);
  } else if (command === "stdio" || command === "attach") {
    await runStdio(paths, parsed);
  } else if (command === "id") {
    console.log(keyId(loadOrCreateKeyPair(paths.keyPath).publicKey));
  } else if (command === "allow") {
    const [id, name, ...extra] = positional;
    if (!id || extra.length > 0) {
      throw new Error("usage: bot-tavern-core allow KEYID [NAME]");
    }
    const allowed = (await adminCall(paths.socketPath, "allow_client", { id, ...(name ? { name } : {}) })) as { id: string };
    console.log(`allowed ${allowed.id}`);
  } else if (command === "clients") {
    const { clients } = (await adminCall(paths.socketPath, "list_clients", {})) as {
      clients: { id: string; name?: string; addedAt: number; revokedAt?: number }[];
    };
    for (const entry of clients) {
      const revoked = entry.revokedAt ? `  revoked ${new Date(entry.revokedAt).toISOString()}` : "";
      console.log(`${entry.id}  ${entry.name ?? "-"}  allowed ${new Date(entry.addedAt).toISOString()}${revoked}`);
    }
  } else if (command === "revoke") {
    const id = needKey(positional, "revoke");
    const revoked = (await adminCall(paths.socketPath, "revoke_client", { id })) as { revoked: string };
    console.log(`revoked ${revoked.revoked}`);
  } else {
    process.stderr.write(USAGE);
    process.exitCode = command ? 2 : 0;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
