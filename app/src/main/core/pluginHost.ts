import { spawn } from "node:child_process";
import { BOARD_PLUGIN_ID, LAUNCHER_PLUGIN_ID, MAX_LINE_BYTES, validatePluginId } from "@bot-tavern/protocol";
import type { AsgReply, AsgRequest } from "../../plugins/asg/shared.js";
import type { EndpointSetting } from "../../shared/settings.js";

export interface PluginContextInfo {
  endpoint: EndpointSetting;
}

export type PluginHandler = (op: string, payload: unknown, context: PluginContextInfo) => Promise<unknown>;

export class PluginHostError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ExternalPluginSpec {
  command: string;
  args?: readonly string[];
  cwd?: string;
  timeoutMs?: number;
}

/** Runs an external plugin out of process over stdio JSON, keeping third-party code outside Electron's bundle. */
export function runExternalPlugin(
  spec: ExternalPluginSpec,
  request: { op: string; payload: unknown },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, [...(spec.args ?? [])], {
      cwd: spec.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const timeoutMs = spec.timeoutMs ?? 30_000;
    let stdout = "";
    let stderr = "";
    let bytes = 0;
    let settled = false;

    const finish = (error: Error | null, value?: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new PluginHostError("timeout", `external plugin ${spec.command} timed out`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > MAX_LINE_BYTES) {
        child.kill();
        finish(new PluginHostError("too_large", "external plugin output exceeded frame limit"));
        return;
      }
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString("utf-8");
      }
    });
    child.once("error", (error) => finish(new PluginHostError("spawn_failed", error.message)));
    child.once("close", (code) => {
      if (settled) {
        return;
      }
      if (code !== 0) {
        finish(new PluginHostError("failed", stderr.trim() || `${spec.command} exited with ${code}`));
        return;
      }
      try {
        finish(null, JSON.parse(stdout));
      } catch {
        finish(new PluginHostError("invalid_output", `${spec.command} returned invalid JSON`));
      }
    });
    child.stdin.end(`${JSON.stringify(request)}\n`);
  });
}

interface RegisteredPlugin {
  ops: ReadonlySet<string>;
  handler: PluginHandler;
}

/** Allow-lists `pluginId` and `op` in main before any host plugin executes. */
export class PluginHost {
  private readonly plugins = new Map<string, RegisteredPlugin>();

  register(pluginId: string, ops: readonly string[], handler: PluginHandler): void {
    const id = validatePluginId(pluginId);
    if (ops.length === 0) {
      throw new PluginHostError("invalid_plugin", `plugin ${id} must allow-list at least one op`);
    }
    this.plugins.set(id, { ops: new Set(ops), handler });
  }

  async invoke(pluginId: unknown, op: unknown, payload: unknown, context: PluginContextInfo): Promise<unknown> {
    if (typeof pluginId !== "string" || typeof op !== "string") {
      throw new PluginHostError("invalid_request", "pluginId and op must be strings");
    }
    const entry = this.plugins.get(pluginId);
    if (!entry) {
      throw new PluginHostError("unknown_plugin", `plugin ${pluginId} is not registered`);
    }
    if (!entry.ops.has(op)) {
      throw new PluginHostError("unknown_op", `op ${op} is not allowed for plugin ${pluginId}`);
    }
    return entry.handler(op, payload, context);
  }
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new PluginHostError("invalid_request", `${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function optStringField(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new PluginHostError("invalid_request", `${key} must be a string`);
  }
  return value;
}

function validateAsgRequest(op: string, payload: unknown): AsgRequest {
  const data = asRecord(payload, "payload");
  if (data.op !== undefined && data.op !== op) {
    throw new PluginHostError("invalid_request", "payload.op must match op");
  }
  const machine = optStringField(data, "machine");
  const withMachine = <T extends object>(req: T): T & { machine?: string } => (machine ? { ...req, machine } : req);
  switch (op) {
    case "search":
      if (typeof data.query !== "string") {
        throw new PluginHostError("invalid_request", "search requires a string query");
      }
      return withMachine({ op: "search", query: data.query, cursor: optStringField(data, "cursor") });
    case "context":
      if (typeof data.sessionId !== "string") {
        throw new PluginHostError("invalid_request", "context requires a string sessionId");
      }
      return withMachine({ op: "context", sessionId: data.sessionId });
    case "sessions":
      return withMachine({ op: "sessions", cursor: optStringField(data, "cursor") });
    case "sync":
      return withMachine({ op: "sync" });
    default:
      throw new PluginHostError("unknown_op", `unknown asg op ${op}`);
  }
}

export function createDefaultPluginHost(
  runAsgFn: (endpoint: EndpointSetting, request: AsgRequest) => Promise<AsgReply>,
  launcherFn: (op: string, payload: unknown, machine: string | undefined) => Promise<unknown>,
): PluginHost {
  const host = new PluginHost();
  // Core checks the arguments and whether launching is allowed; main only limits the ops.
  const launch = async (op: string, payload: unknown) => {
    const { machine, ...rest } = asRecord(payload, "payload");
    return launcherFn(op, rest, optStringField({ machine }, "machine"));
  };
  host.register(LAUNCHER_PLUGIN_ID, ["spawn_agent", "restart_agent", "stop_agent", "list_processes", "read_output"], launch);
  // The board starts an agent for a card, and may do nothing else with agents.
  host.register(BOARD_PLUGIN_ID, ["spawn_agent"], launch);
  host.register("asg", ["search", "context", "sessions", "sync"], async (op, payload, context) => {
    try {
      const request = validateAsgRequest(op, payload);
      return await runAsgFn(context.endpoint, request);
    } catch (error) {
      if (error instanceof PluginHostError) {
        return { ok: false, code: error.code, message: error.message } satisfies AsgReply;
      }
      throw error;
    }
  });
  return host;
}
