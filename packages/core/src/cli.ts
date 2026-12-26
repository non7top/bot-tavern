#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { LineSplitter } from "@bot-tavern/protocol";
import { keyId, loadOrCreateKeyPair } from "@bot-tavern/secure";
import { Core } from "./core.js";
import { createDefaultHostRunner } from "./hostRunner.js";
import { type CorePaths, resolveCorePaths } from "./paths.js";
import { CoreServer } from "./server.js";
import { CORE_VERSION } from "./version.js";

const USAGE = `usage: bot-tavern-core <command> [--socket PATH] [--state-dir DIR]

  run [--listen HOST:PORT]   start Core on the local socket; with --listen, also on an encrypted network port
  stdio                      serve JSON-RPC directly over stdin/stdout
  version                    print Core's version and build
  id                         print the Core key id a client types to trust this server
  allow KEYID [NAME]         let the client with that key id connect to the network port (Core must run with --listen)
  clients                    list the allowed client keys
  revoke KEYID               remove a client key and drop its connections
`;

interface Parsed {
  command: string | undefined;
  positional: string[];
  paths: CorePaths;
  listen: { host: string; port: number } | null;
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
  for (let i = 0; i < rest.length; i++) {
    const option = rest[i] as string;
    if (!option.startsWith("--")) {
      positional.push(option);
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
    } else {
      throw new Error(`unknown option ${option}`);
    }
  }
  return { command, positional, paths: resolveCorePaths(env), listen };
}

function createCore(paths: CorePaths): Core {
  return new Core({
    projectsPath: paths.projectsPath,
    pluginDataDir: paths.pluginDataDir,
    version: CORE_VERSION,
    hostRunner: createDefaultHostRunner({ targets: { local: { kind: "local" } } }),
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

async function runDaemon(paths: CorePaths, listen: Parsed["listen"]): Promise<void> {
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const core = createCore(paths);
  const server = new CoreServer(core);
  try {
    await server.listenSocket(paths.socketPath);
    if (listen) {
      const netInfo = await server.listenNetwork({
        ...listen,
        keyPath: paths.keyPath,
        clientsPath: paths.clientsPath,
        onUnknownClient: (id, name, address) =>
          console.error(`client ${id}${name ? ` (${name})` : ""} from ${address} wants to connect: run bot-tavern-core allow ${id}`),
      });
      console.log(`core listening on ${listen.host}:${netInfo.port} (encrypted), key id ${netInfo.keyId}`);
    } else {
      console.log("no network port: add --listen HOST:PORT to accept encrypted connections from other machines");
    }
  } catch (error) {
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
  await server.close();
}

async function runStdio(paths: CorePaths): Promise<void> {
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const core = createCore(paths);
  const server = new CoreServer(core);
  await new Promise<void>((resolve) => {
    const detach = server.attachStreams(process.stdin, process.stdout, true);
    const finish = () => {
      detach();
      resolve();
    };
    process.stdin.once("end", finish);
    process.stdin.once("close", finish);
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
  });
  await server.close();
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
  const { command, positional, paths, listen } = parse(argv);
  if (command === "run") {
    await runDaemon(paths, listen);
  } else if (command === "stdio") {
    await runStdio(paths);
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
