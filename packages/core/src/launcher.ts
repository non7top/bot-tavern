import { randomBytes } from "node:crypto";
import { type AgentProcess, LAUNCHER_PLUGIN_ID, LAUNCHER_PRESETS, type LauncherPreset, type LauncherReply } from "@bot-tavern/protocol";
import { CoreError, ERR_INVALID, ERR_METHOD } from "./errors.js";
import type { HostCommandOutput, HostOpContext, HostRunner } from "./hostRunner.js";

const SHELL_LINES: Record<LauncherPreset, string> = {
  claude: "exec claude",
  opencode: "exec opencode",
  // The Antigravity bridge sets no agent label of its own.
  agy: "CHATTER_AGENT=agy exec agy",
};

const SESSION_NAME = new RegExp(`^bt_(${LAUNCHER_PRESETS.join("|")})_[0-9a-f]{8}$`);
// The paths go last because they may contain the separator; a tab cannot be in either.
const LIST_FORMAT = "#{session_name}|#{pane_dead}|#{pane_dead_status}|#{session_created}|#{@bt_cwd}\t#{@bt_project}";
const OUTPUT_LINES = 500;

const failure = (code: string, message: string) => ({ ok: false, code, message }) as const;

const noServer = (output: HostCommandOutput) => /no server running|error connecting to/.test(output.stderr);

function tmuxFailure(output: HostCommandOutput) {
  if (output.code === "ENOENT" || output.code === 127) {
    return failure("not_installed", "tmux is not installed on this machine");
  }
  if (noServer(output) || /can't find (session|pane)/.test(output.stderr)) {
    return failure("not_found", "no such agent process");
  }
  return failure("failed", output.stderr.trim() || `tmux exited with ${String(output.code)}`);
}

export function parseProcesses(stdout: string): AgentProcess[] {
  const processes: AgentProcess[] = [];
  for (const line of stdout.split("\n")) {
    const [name = "", dead, status, created, ...paths] = line.split("|");
    const preset = SESSION_NAME.exec(name)?.[1] as LauncherPreset | undefined;
    if (preset) {
      const [cwd = "", projectPath] = paths.join("|").split("\t");
      processes.push({
        name,
        preset,
        cwd,
        projectPath: projectPath || cwd,
        // No status after a signal, and tmux 3.3a now and then loses that of a pane that exits at once.
        exitCode: dead === "1" ? Number(status || -1) : null,
        startedAt: Number(created) * 1000,
      });
    }
  }
  return processes;
}

// tmux reads a trailing ";" as a command separator.
const usablePath = (dir: string) => dir.startsWith("/") && !/;$|[\t\n]/.test(dir);

/** Makes `<project>.worktrees/<name>` on a new branch. Nothing here ever removes one: it holds the agent's work. */
async function addWorktree(project: string, name: string, context: HostOpContext) {
  const top = await context.runCommand("git", ["-C", project, "rev-parse", "--show-prefix"]);
  if (top.code !== 0 || top.stdout.trim()) {
    return failure("not_a_repository", "a worktree needs the project to be the top directory of a git repository");
  }
  const dir = `${project.replace(/\/+$/, "")}.worktrees/${name}`;
  const added = await context.runCommand("git", ["-C", project, "worktree", "add", "-b", `bt/${name}`, dir]);
  return added.code === 0 ? { ok: true as const, dir } : failure("failed", added.stderr.trim() || "git worktree add failed");
}

async function spawnAgent(
  preset: LauncherPreset,
  project: string,
  worktree: boolean,
  context: HostOpContext,
): Promise<LauncherReply<"spawn_agent">> {
  if (!usablePath(project)) {
    return failure("invalid_request", "the project path cannot be used to start an agent");
  }
  // tmux starts in the home directory, without an error, when -c does not exist.
  if ((await context.runCommand("test", ["-d", project])).code !== 0) {
    return failure("not_found", "the project directory does not exist on this machine");
  }
  const name = `bt_${preset}_${randomBytes(4).toString("hex")}`;
  let cwd = project;
  if (worktree) {
    // Checked first, so a machine without tmux is not left with a stray worktree.
    const tmux = await context.runCommand("tmux", ["-V"]);
    if (tmux.code !== 0) {
      return tmuxFailure(tmux);
    }
    const added = await addWorktree(project, name, context);
    if (!added.ok) {
      return added;
    }
    cwd = added.dir;
  }
  const output = await context.runCommand("tmux", [
    ...["new-session", "-d", "-s", name, "-x", "200", "-y", "50"],
    // -c is format-expanded, and "#(...)" in a format runs a command.
    ...["-c", cwd.replaceAll("#", "##")],
    // Interactive, so PATH set up in the shell rc file applies.
    ...["bash", "-lic", SHELL_LINES[preset], ";"],
    ...["set-option", "-w", "-t", `${name}:`, "remain-on-exit", "on", ";"],
    ...["set-option", "-t", `${name}:`, "@bt_cwd", cwd, ";"],
    ...["set-option", "-t", `${name}:`, "@bt_project", project],
  ]);
  return output.code === 0 ? { ok: true, data: { name } } : tmuxFailure(output);
}

async function restartAgent(name: string, project: string, context: HostOpContext): Promise<LauncherReply<"restart_agent">> {
  const listed = await context.runCommand("tmux", ["list-sessions", "-F", LIST_FORMAT]);
  if (listed.code !== 0) {
    return tmuxFailure(listed);
  }
  // Only an agent of this project, so an archived one cannot be restarted through another.
  if (!parseProcesses(listed.stdout).some((p) => p.name === name && p.projectPath === project)) {
    return failure("not_found", "no such agent process in this project");
  }
  const output = await context.runCommand("tmux", ["respawn-pane", "-k", "-t", `=${name}:`]);
  return output.code === 0 ? { ok: true, data: { name } } : tmuxFailure(output);
}

async function runLauncherOp(op: string, payload: unknown, context: HostOpContext): Promise<LauncherReply> {
  const { preset, cwd, name, worktree } = (payload ?? {}) as Record<"preset" | "cwd" | "name" | "worktree", unknown>;
  if (op === "list_presets") {
    return { ok: true, data: { presets: [...LAUNCHER_PRESETS] } };
  }
  if (op === "spawn_agent") {
    const known = LAUNCHER_PRESETS.find((id) => id === preset);
    if (!known || typeof cwd !== "string") {
      throw new CoreError(ERR_INVALID, "spawn_agent needs a preset id and a project");
    }
    return spawnAgent(known, cwd, worktree === true, context);
  }
  if (op === "list_processes") {
    const output = await context.runCommand("tmux", ["list-sessions", "-F", LIST_FORMAT]);
    if (output.code === 0) {
      return { ok: true, data: { processes: parseProcesses(output.stdout) } };
    }
    return noServer(output) ? { ok: true, data: { processes: [] } } : tmuxFailure(output);
  }
  if (op !== "stop_agent" && op !== "read_output" && op !== "restart_agent") {
    throw new CoreError(ERR_METHOD, `unknown launcher op ${op}`);
  }
  if (typeof name !== "string" || !SESSION_NAME.test(name)) {
    return failure("invalid_request", "invalid process name");
  }
  if (op === "restart_agent") {
    if (typeof cwd !== "string") {
      throw new CoreError(ERR_INVALID, "restart_agent needs a project");
    }
    return restartAgent(name, cwd, context);
  }
  if (op === "stop_agent") {
    const output = await context.runCommand("tmux", ["kill-session", "-t", `=${name}`]);
    return output.code === 0 ? { ok: true, data: {} } : tmuxFailure(output);
  }
  const output = await context.runCommand("tmux", ["capture-pane", "-p", "-J", "-S", `-${OUTPUT_LINES}`, "-t", `=${name}:`]);
  return output.code === 0 ? { ok: true, data: { output: output.stdout.trimEnd() } } : tmuxFailure(output);
}

/** Runs preset agents in detached tmux sessions, so they outlive the core and need no daemon of ours. */
export function registerLauncherPlugin(runner: HostRunner): void {
  runner.register(LAUNCHER_PLUGIN_ID, ["list_presets", "spawn_agent", "restart_agent", "stop_agent", "list_processes", "read_output"], runLauncherOp);
}
