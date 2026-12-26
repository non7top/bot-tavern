import {
  asgArgs as coreAsgArgs,
  buildHostCommand,
  execHostCommand,
  type HostCommand,
  parseAsgOutput,
} from "@bot-tavern/core";
import { hostTargetForSetting } from "../../main/core/coreManager.js";
import type { EndpointSetting } from "../../shared/settings.js";
import type { AsgReply, AsgRequest } from "./shared.js";

export type Command = { command: string; args: string[]; timeoutMs: number };

export interface Exit {
  stdout: string;
  stderr: string;
  code: number | string | null;
}

export type Exec = (command: Command) => Promise<Exit>;

const MINUTE = 60_000;

export function asgCommand(endpoint: EndpointSetting, request: AsgRequest): Command {
  const argsOrErr = coreAsgArgs(request.op, request);
  if (!Array.isArray(argsOrErr)) {
    throw new Error(argsOrErr.ok ? "invalid asg args" : argsOrErr.message);
  }
  const target = hostTargetForSetting(endpoint);
  if (!target || target.kind === "remote") {
    throw new Error("session search is not available over the hub's network port; connect through WSL or ssh");
  }
  const built: HostCommand = buildHostCommand(target, "agent-session-grep", argsOrErr);
  return {
    command: built.command,
    args: built.args,
    timeoutMs: request.op === "sync" ? 10 * MINUTE : MINUTE,
  };
}

export const execCommand: Exec = (cmd) => execHostCommand(cmd);

export function readReply(exit: Exit): AsgReply {
  return parseAsgOutput(exit);
}

/** Local fallback executor delegating to Core's host command builder when no live Core host runner is active. */
export async function runAsg(endpoint: EndpointSetting, request: AsgRequest, exec: Exec = execCommand): Promise<AsgReply> {
  const argsOrErr = coreAsgArgs(request.op, request);
  if (!Array.isArray(argsOrErr)) {
    return argsOrErr;
  }
  const target = hostTargetForSetting(endpoint);
  if (!target || target.kind === "remote") {
    return {
      ok: false,
      code: "unavailable",
      message: "session search is not available over the hub's network port; connect through WSL or ssh",
    };
  }
  const built = buildHostCommand(target, "agent-session-grep", argsOrErr);
  const timeoutMs = request.op === "sync" ? 10 * MINUTE : MINUTE;
  return parseAsgOutput(await exec({ command: built.command, args: built.args, timeoutMs }));
}
