#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { attach } from "./attach.js";
import { startDaemon } from "./daemon.js";
import { type HubPaths, resolvePaths } from "./paths.js";
import { HubServer } from "./server.js";

const USAGE = `usage: bot-tavern-hub <command> [--socket PATH] [--state-dir DIR]

  run      start the hub and listen on the local socket
  attach   bridge stdin/stdout to the hub's socket, starting the hub if needed
`;

function parse(argv: string[]): { command: string | undefined; paths: HubPaths } {
  const [command, ...rest] = argv;
  const env = { ...process.env };
  for (let i = 0; i < rest.length; i += 2) {
    const value = rest[i + 1];
    if (!value) {
      throw new Error(`${rest[i]} needs a value`);
    }
    if (rest[i] === "--socket") {
      env.BOT_TAVERN_SOCKET = value;
    } else if (rest[i] === "--state-dir") {
      env.BOT_TAVERN_STATE_DIR = value;
    } else {
      throw new Error(`unknown option ${rest[i]}`);
    }
  }
  return { command, paths: resolvePaths(env) };
}

async function run(paths: HubPaths): Promise<void> {
  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  const daemon = await startDaemon({
    journalPath: paths.journalPath,
    stateDir: paths.stateDir,
    onError: (error) => console.error("refresh failed:", error),
  });
  const server = new HubServer(daemon.hub);
  try {
    await server.listen(paths.socketPath);
  } catch (error) {
    await daemon.stop();
    throw error;
  }
  fs.writeFileSync(paths.pidPath, `${process.pid}\n`, { mode: 0o600 });
  console.error(`hub listening on ${paths.socketPath}`);
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  fs.rmSync(paths.pidPath, { force: true });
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

async function main(): Promise<void> {
  const { command, paths } = parse(process.argv.slice(2));
  if (command === "run") {
    await run(paths);
  } else if (command === "attach") {
    await attach({
      socketPath: paths.socketPath,
      input: process.stdin,
      output: process.stdout,
      startDaemon: () => startInBackground(paths),
    });
  } else {
    process.stderr.write(USAGE);
    process.exitCode = command ? 2 : 0;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
