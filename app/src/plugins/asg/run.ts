import { execFile } from "node:child_process";
import type { EndpointSetting } from "../../shared/settings.js";
import type { AsgReply, AsgRequest } from "./shared.js";

const BINARY = "agent-session-grep";
const SESSION_ID = /^ses_v1_[A-Za-z0-9._-]+$/;
const MINUTE = 60_000;

export interface Command {
  command: string;
  args: string[];
  timeoutMs: number;
}

export interface Exit {
  stdout: string;
  stderr: string;
  /** The exit code, or a spawn error code such as ENOENT. */
  code: number | string;
}

export type Exec = (command: Command) => Promise<Exit>;

class AsgError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function asgArgs(request: AsgRequest): string[] {
  switch (request?.op) {
    case "search": {
      const query = typeof request.query === "string" ? request.query.trim() : "";
      // The CLI picks its flags out of any position, so a query must not look like one.
      if (query === "" || query.startsWith("-")) {
        throw new AsgError("invalid_request", "type something to search for that does not start with a dash");
      }
      const cursor = typeof request.cursor === "string" ? ["--cursor", request.cursor] : [];
      return ["--robot", "search", query, "--group-by-session", "--max-items", "30", ...cursor];
    }
    case "context":
      if (typeof request.sessionId !== "string" || !SESSION_ID.test(request.sessionId)) {
        throw new AsgError("invalid_request", "not a session id");
      }
      // The default mainline policy stops at the first broken parent link, a few messages into a long session.
      return ["--robot", "context", request.sessionId, "--policy", "full", "--max-messages", "20000", "--max-bytes", "16000000"];
    case "sessions": {
      const cursor = typeof request.cursor === "string" ? ["--cursor", request.cursor] : [];
      return ["--robot", "sessions", "--max-items", "50", ...cursor];
    }
    case "sync":
      return ["--robot", "sync", "--discover"];
    default:
      throw new AsgError("invalid_request", "unknown request");
  }
}

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** asg reads the session files of the machine it runs on, so it runs where the connection setting puts the agents. */
export function asgCommand(endpoint: EndpointSetting, request: AsgRequest): Command {
  const args = asgArgs(request);
  const timeoutMs = request.op === "sync" ? 10 * MINUTE : MINUTE;
  switch (endpoint.kind) {
    case "direct":
    case "local":
    case "socket":
      return { command: BINARY, args, timeoutMs };
    case "wsl": {
      const target = [...(endpoint.distro ? ["-d", endpoint.distro] : []), ...(endpoint.user ? ["-u", endpoint.user] : [])];
      // A login shell finds a user-local install; the arguments stay positional, so the shell never parses them.
      return { command: "wsl.exe", args: [...target, "-e", "bash", "-lc", `exec ${BINARY} "$@"`, BINARY, ...args], timeoutMs };
    }
    case "ssh":
      // ssh hands the remote shell one string, so every argument is quoted.
      return { command: "ssh", args: ["-T", "-o", "BatchMode=yes", endpoint.host, BINARY, ...args.map(shellQuote)], timeoutMs };
    case "network":
      throw new AsgError("unavailable", "session search is not available over the hub's network port; connect through WSL or ssh");
  }
}

export const execCommand: Exec = ({ command, args, timeoutMs }) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? (error.killed ? "ETIMEDOUT" : (error.code ?? 1)) : 0;
      resolve({ stdout, stderr, code });
    });
  });

interface Envelope {
  ok?: boolean;
  data?: unknown;
  page?: { next_cursor?: string | null };
  warnings?: unknown[];
  error?: { code?: string; message?: string };
}

export function readReply({ stdout, stderr, code }: Exit): AsgReply {
  let envelope: Envelope | null = null;
  try {
    envelope = JSON.parse(stdout) as Envelope;
  } catch {
    // explained below from the exit code
  }
  if (envelope?.ok === true) {
    return {
      ok: true,
      data: envelope.data,
      nextCursor: envelope.page?.next_cursor ?? null,
      warnings: (envelope.warnings ?? []).map(String),
    };
  }
  if (envelope?.error) {
    return { ok: false, code: envelope.error.code ?? "internal", message: envelope.error.message ?? "agent-session-grep failed" };
  }
  if (code === "ENOENT" || code === 127) {
    return { ok: false, code: "not_installed", message: `${BINARY} is not installed where the agents run, or not on its PATH` };
  }
  return { ok: false, code: "failed", message: stderr.trim().slice(-500) || `${BINARY} exited with ${code}` };
}

export async function runAsg(endpoint: EndpointSetting, request: AsgRequest, exec: Exec = execCommand): Promise<AsgReply> {
  try {
    return readReply(await exec(asgCommand(endpoint, request)));
  } catch (error) {
    if (error instanceof AsgError) {
      return { ok: false, code: error.code, message: error.message };
    }
    throw error;
  }
}
