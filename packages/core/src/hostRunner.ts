import { spawn } from "node:child_process";
import { validatePluginId } from "@bot-tavern/protocol";
import { CoreError, ERR_INVALID, ERR_METHOD, ERR_NOT_FOUND, ERR_UNAVAILABLE } from "./errors.js";
import { registerLauncherPlugin } from "./launcher.js";

export interface HostInvokeRequest {
  pluginId: string;
  op: string;
  payload?: unknown;
  machine?: string;
}

export type HostTarget =
  | { kind: "local" }
  | { kind: "wsl"; distro?: string; user?: string }
  | { kind: "ssh"; host: string; port?: number }
  | { kind: "remote"; invoke: (request: HostInvokeRequest) => Promise<unknown> };

export interface HostCommand {
  command: string;
  args: string[];
  timeoutMs?: number;
}

export interface HostCommandOutput {
  stdout: string;
  stderr: string;
  code: number | string | null;
}

export type HostExec = (cmd: HostCommand) => Promise<HostCommandOutput>;

export interface HostOpContext {
  machine: string;
  target: Exclude<HostTarget, { kind: "remote" }>;
  runCommand: (program: string, args: readonly string[], timeoutMs?: number) => Promise<HostCommandOutput>;
}

export type HostOpHandler = (op: string, payload: unknown, context: HostOpContext) => Promise<unknown>;

const DEFAULT_TIMEOUT_MS = 60_000;
const SYNC_TIMEOUT_MS = 10 * 60_000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const SEARCH_PAGE_LIMIT = 30;
const SESSION_PAGE_LIMIT = 50;
const SESSION_ID = /^ses_v1_[A-Za-z0-9._-]+$/;

const quoteSh = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/** Builds an injection-safe local, WSL, or SSH invocation for an allow-listed host binary. */
export function buildHostCommand(
  target: Exclude<HostTarget, { kind: "remote" }>,
  program: string,
  args: readonly string[],
): HostCommand {
  if (!program || !/^[a-zA-Z0-9._/-]+$/.test(program)) {
    throw new CoreError(ERR_INVALID, "invalid host program name");
  }
  if (target.kind === "local") {
    return { command: program, args: [...args] };
  }
  if (target.kind === "wsl") {
    const wslArgs: string[] = [];
    if (target.distro) {
      wslArgs.push("-d", target.distro);
    }
    if (target.user) {
      wslArgs.push("-u", target.user);
    }
    wslArgs.push("-e", "bash", "-lc", `exec ${quoteSh(program)} "$@"`, "_", ...args);
    return { command: "wsl.exe", args: wslArgs };
  }
  const sshArgs: string[] = ["-T", "-o", "BatchMode=yes"];
  if (target.port !== undefined) {
    sshArgs.push("-p", String(target.port));
  }
  sshArgs.push(target.host, [program, ...args].map(quoteSh).join(" "));
  return { command: "ssh", args: sshArgs };
}

export function execHostCommand(cmd: HostCommand, timeoutMs = cmd.timeoutMs ?? DEFAULT_TIMEOUT_MS): Promise<HostCommandOutput> {
  return new Promise((resolve) => {
    const child = spawn(cmd.command, cmd.args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let bytes = 0;
    let settled = false;

    const finish = (output: HostCommandOutput) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(output);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish({ stdout, stderr: stderr || `${cmd.command} timed out`, code: "ETIMEDOUT" });
    }, timeoutMs);

    const capture = (chunk: Buffer, target: "stdout" | "stderr") => {
      bytes += chunk.byteLength;
      if (bytes > MAX_OUTPUT_BYTES) {
        child.kill();
        finish({ stdout: "", stderr: "host command output exceeded limit", code: "EMSGSIZE" });
        return;
      }
      if (target === "stdout") {
        stdout += chunk.toString("utf-8");
      } else {
        stderr += chunk.toString("utf-8");
      }
    };

    child.stdout.on("data", (chunk: Buffer) => capture(chunk, "stdout"));
    child.stderr.on("data", (chunk: Buffer) => capture(chunk, "stderr"));
    child.once("error", (error: NodeJS.ErrnoException) => {
      finish({ stdout: "", stderr: error.message, code: error.code ?? error.message });
    });
    child.once("close", (code) => {
      finish({ stdout, stderr, code });
    });
  });
}

export interface HostRunnerOptions {
  targets?: Record<string, HostTarget>;
  exec?: HostExec;
}

/** Executes allow-listed plugin operations on target machines without requiring a chat daemon. */
export class HostRunner {
  private readonly targets = new Map<string, HostTarget>();
  private readonly plugins = new Map<string, { ops: Set<string>; handler: HostOpHandler }>();
  private readonly exec: HostExec;

  constructor(options: HostRunnerOptions = {}) {
    this.exec = options.exec ?? ((cmd) => execHostCommand(cmd));
    for (const [machine, target] of Object.entries(options.targets ?? {})) {
      this.setTarget(machine, target);
    }
  }

  setTarget(machine: string, target: HostTarget): void {
    const key = machine.trim();
    if (!key) {
      throw new CoreError(ERR_INVALID, "machine name must not be empty");
    }
    this.targets.set(key, target);
  }

  removeTarget(machine: string): boolean {
    return this.targets.delete(machine);
  }

  listMachines(): string[] {
    return [...this.targets.keys()];
  }

  register(pluginId: string, ops: readonly string[], handler: HostOpHandler): void {
    let id: string;
    try {
      id = validatePluginId(pluginId);
    } catch (error) {
      throw new CoreError(ERR_INVALID, error instanceof Error ? error.message : String(error));
    }
    if (ops.length === 0) {
      throw new CoreError(ERR_INVALID, `plugin ${id} must allow-list at least one op`);
    }
    this.plugins.set(id, { ops: new Set(ops), handler });
  }

  async invoke(request: HostInvokeRequest): Promise<unknown> {
    const plugin = this.plugins.get(request.pluginId);
    if (!plugin) {
      throw new CoreError(ERR_METHOD, `host plugin ${request.pluginId} is not registered`);
    }
    if (!plugin.ops.has(request.op)) {
      throw new CoreError(ERR_METHOD, `host op ${request.op} is not allowed for ${request.pluginId}`);
    }
    const { machine, target } = this.resolveTarget(request.machine);
    if (target.kind === "remote") {
      return target.invoke({ ...request, machine });
    }
    return plugin.handler(request.op, request.payload, {
      machine,
      target,
      runCommand: (program, args, timeoutMs) => this.exec({ ...buildHostCommand(target, program, args), timeoutMs }),
    });
  }

  private resolveTarget(machine?: string): { machine: string; target: HostTarget } {
    if (machine !== undefined) {
      const target = this.targets.get(machine);
      if (!target) {
        throw new CoreError(ERR_NOT_FOUND, `unknown host machine ${machine}`);
      }
      return { machine, target };
    }
    if (this.targets.size === 0) {
      throw new CoreError(ERR_UNAVAILABLE, "no host target configured");
    }
    if (this.targets.size > 1) {
      throw new CoreError(ERR_INVALID, "machine is required when multiple host targets exist");
    }
    const [onlyMachine, onlyTarget] = this.targets.entries().next().value as [string, HostTarget];
    return { machine: onlyMachine, target: onlyTarget };
  }
}

export type AsgReply =
  | { ok: true; data: Record<string, unknown>; nextCursor: string | null; warnings: string[] }
  | { ok: false; code: string; message: string };

function asObj(payload: unknown): Record<string, unknown> {
  if (payload === undefined) {
    return {};
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new CoreError(ERR_INVALID, "payload must be an object");
  }
  return payload as Record<string, unknown>;
}

export function asgArgs(op: string, payload: unknown): string[] | AsgReply {
  const obj = asObj(payload);
  switch (op) {
    case "search": {
      const query = typeof obj.query === "string" ? obj.query.trim() : "";
      if (!query) {
        return { ok: false, code: "invalid_request", message: "query must not be empty" };
      }
      if (query.startsWith("-")) {
        return { ok: false, code: "invalid_request", message: "query must not start with '-'" };
      }
      if (obj.cursor !== undefined && (typeof obj.cursor !== "string" || obj.cursor.startsWith("-"))) {
        return { ok: false, code: "invalid_request", message: "cursor must be a non-flag string" };
      }
      const args = ["--robot", "search", query, "--group-by-session", "--max-items", String(SEARCH_PAGE_LIMIT)];
      if (obj.cursor) {
        args.push("--cursor", obj.cursor);
      }
      return args;
    }
    case "context": {
      if (typeof obj.sessionId !== "string" || !SESSION_ID.test(obj.sessionId)) {
        return { ok: false, code: "invalid_request", message: "invalid sessionId" };
      }
      return ["--robot", "context", obj.sessionId, "--policy", "full", "--max-messages", "20000", "--max-bytes", "16000000"];
    }
    case "sessions": {
      if (obj.cursor !== undefined && (typeof obj.cursor !== "string" || obj.cursor.startsWith("-"))) {
        return { ok: false, code: "invalid_request", message: "cursor must be a non-flag string" };
      }
      const args = ["--robot", "sessions", "--max-items", String(SESSION_PAGE_LIMIT)];
      if (obj.cursor) {
        args.push("--cursor", obj.cursor);
      }
      return args;
    }
    case "sync":
      return ["--robot", "sync", "--discover"];
    default:
      throw new CoreError(ERR_METHOD, `unknown asg op ${op}`);
  }
}

export function parseAsgOutput(output: HostCommandOutput): AsgReply {
  if (output.code === "ENOENT" || output.code === 127) {
    return { ok: false, code: "not_installed", message: "agent-session-grep is not installed on this machine" };
  }
  try {
    const parsed = JSON.parse(output.stdout) as {
      ok?: boolean;
      data?: Record<string, unknown>;
      page?: { next_cursor?: string | null };
      warnings?: string[];
      error?: { code?: string; message?: string };
    };
    if (parsed.ok) {
      return {
        ok: true,
        data: parsed.data ?? {},
        nextCursor: parsed.page?.next_cursor ?? null,
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      };
    }
    if (parsed.error) {
      return {
        ok: false,
        code: parsed.error.code ?? "failed",
        message: parsed.error.message ?? "agent-session-grep failed",
      };
    }
  } catch {
    // non-JSON output falls through to stderr/exit-code error below
  }
  return {
    ok: false,
    code: "failed",
    message: output.stderr.trim() || `agent-session-grep exited with ${String(output.code)}`,
  };
}

/** Registers session search as the first built-in allow-listed plugin on a HostRunner. */
export function registerAsgPlugin(runner: HostRunner): void {
  runner.register("asg", ["search", "context", "sessions", "sync"], async (op, payload, context) => {
    const argsOrError = asgArgs(op, payload);
    if (!Array.isArray(argsOrError)) {
      return argsOrError;
    }
    const output = await context.runCommand("agent-session-grep", argsOrError, op === "sync" ? SYNC_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
    return parseAsgOutput(output);
  });
}

export function createDefaultHostRunner(options: HostRunnerOptions = {}): HostRunner {
  const runner = new HostRunner(options);
  registerAsgPlugin(runner);
  registerLauncherPlugin(runner);
  return runner;
}
