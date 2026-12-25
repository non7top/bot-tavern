#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { keyId, loadOrCreateKeyPair } from "@bot-tavern/secure";
import { AdminError, adminCall } from "./admin.js";
import { attach } from "./attach.js";
import { startDaemon } from "./daemon.js";
import { errorText, log } from "./log.js";
import { Network, parseListen } from "./network.js";
import { type HubPaths, resolvePaths } from "./paths.js";
import { HubServer } from "./server.js";
import { startTitle } from "./title.js";
import { HUB_VERSION } from "./version.js";

const USAGE = `usage: bot-tavern-hub <command> [--socket PATH] [--state-dir DIR]

  run [--listen HOST:PORT]   start the hub on the local socket; with --listen, also on an encrypted network port
  attach                     bridge stdin/stdout to the hub's socket, starting the hub if needed
  version                    print the hub's version and build
  id                         print the hub key id a client types to trust this hub
  allow KEYID [NAME]         let the app with that key id connect to the network port (the hub must run with --listen)
  clients                    list the allowed client keys
  revoke KEYID               remove a client key and drop its connections
`;

interface Parsed {
  command: string | undefined;
  positional: string[];
  paths: HubPaths;
  listen: { host: string; port: number } | null;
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
      env.BOT_TAVERN_SOCKET = value;
    } else if (option === "--state-dir") {
      env.BOT_TAVERN_STATE_DIR = value;
    } else if (option === "--listen") {
      listen = parseListen(value);
    } else {
      throw new Error(`unknown option ${option}`);
    }
  }
  return { command, positional, paths: resolvePaths(env), listen };
}

async function run(paths: HubPaths, listen: Parsed["listen"]): Promise<void> {
  log("INFO", `bot-tavern-hub ${HUB_VERSION} starting`);
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const daemon = await startDaemon({
    journalPath: paths.journalPath,
    stateDir: paths.stateDir,
    rolesPath: paths.rolesPath,
    customRoomsPath: paths.customRoomsPath,
    filesDir: paths.filesDir,
    onError: (error) => log("ERROR", `refresh failed: ${errorText(error)}`),
  });
  const server = new HubServer(daemon.hub);
  let network: Network | null = null;
  try {
    await server.listen(paths.socketPath);
    if (listen) {
      network = new Network(server, {
        ...listen,
        keyPath: paths.keyPath,
        clientsPath: paths.clientsPath,
        onUnknownClient: (id, name, address) =>
          log("INFO", `app ${id}${name ? ` (${name})` : ""} from ${address} wants to connect: run bot-tavern-hub allow ${id}`),
      });
      await network.start();
    }
  } catch (error) {
    await network?.stop();
    await server.close();
    await daemon.stop();
    throw error;
  }
  fs.writeFileSync(paths.pidPath, `${process.pid}\n`, { mode: 0o600 });
  log("INFO", `hub listening on ${paths.socketPath}`);
  if (network && listen) {
    log("INFO", `hub listening on ${listen.host}:${network.port} (encrypted), key id ${network.keyId}`);
    log("INFO", "to let an app in, run: bot-tavern-hub allow KEYID (the app shows its key id, and this log shows it when the app connects)");
  } else {
    log("INFO", "no network port: add --listen HOST:PORT to accept encrypted connections from other machines");
  }
  const stopTitle = startTitle("bot-tavern-hub", () => ({
    clients: server.clientCount,
    agents: daemon.hub.listRooms().reduce((sum, room) => sum + room.peers.length, 0),
  }));
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  stopTitle();
  fs.rmSync(paths.pidPath, { force: true });
  await network?.stop();
  await server.close();
  await daemon.stop();
}

function startInBackground(paths: HubPaths): void {
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const log = fs.openSync(paths.logPath, "a", 0o600);
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "run", "--socket", paths.socketPath, "--state-dir", paths.stateDir],
    { detached: true, stdio: ["ignore", log, log] },
  );
  child.unref();
  fs.closeSync(log);
}

/** Talks to the running hub over its local socket; the network port never offers these commands. */
async function admin(paths: HubPaths, method: string, params: unknown): Promise<unknown> {
  try {
    return await adminCall(paths.socketPath, method, params);
  } catch (error) {
    if (error instanceof AdminError && error.code === -32601) {
      throw new Error("the running hub does not accept network clients; restart it with run --listen HOST:PORT");
    }
    throw error;
  }
}

const needName = (positional: string[], command: string): string => {
  const name = positional[0];
  if (!name || positional.length > 1) {
    throw new Error(`usage: bot-tavern-hub ${command} KEYID`);
  }
  return name;
};

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "version" || argv[0] === "--version") {
    console.log(`bot-tavern-hub ${HUB_VERSION}`);
    return;
  }
  const { command, positional, paths, listen } = parse(argv);
  if (command === "run") {
    try {
      await run(paths, listen);
    } catch (error) {
      log("ERROR", errorText(error));
      process.exit(1);
    }
  } else if (command === "attach") {
    await attach({
      socketPath: paths.socketPath,
      input: process.stdin,
      output: process.stdout,
      startDaemon: () => startInBackground(paths),
    });
  } else if (command === "id") {
    console.log(keyId(loadOrCreateKeyPair(paths.keyPath).publicKey));
  } else if (command === "allow") {
    const [id, name, ...extra] = positional;
    if (!id || extra.length > 0) {
      throw new Error("usage: bot-tavern-hub allow KEYID [NAME]");
    }
    const allowed = (await admin(paths, "allow_client", { id, ...(name ? { name } : {}) })) as { id: string };
    console.log(`allowed ${allowed.id}`);
  } else if (command === "clients") {
    const { clients } = (await admin(paths, "list_clients", {})) as { clients: { id: string; name?: string; addedAt: number; revokedAt?: number }[] };
    for (const entry of clients) {
      const revoked = entry.revokedAt ? `  revoked ${new Date(entry.revokedAt).toISOString()}` : "";
      console.log(`${entry.id}  ${entry.name ?? "-"}  allowed ${new Date(entry.addedAt).toISOString()}${revoked}`);
    }
  } else if (command === "revoke") {
    const id = needName(positional, "revoke");
    const revoked = (await admin(paths, "revoke_client", { id })) as { revoked: string };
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
