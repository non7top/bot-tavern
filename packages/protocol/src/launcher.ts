/** `host_invoke` plugin that launches agents; `projectId` is resolved by the core, a client never sends a path. */
export const LAUNCHER_PLUGIN_ID = "launcher";

export const LAUNCHER_PRESETS = ["claude", "opencode", "agy"] as const;
export type LauncherPreset = (typeof LAUNCHER_PRESETS)[number];

const WORKTREE_DIR = /^(.+)\.worktrees\/bt_(?:claude|opencode|agy)_[0-9a-f]{8}$/;

/** The project a launcher worktree was made from, or null for any other directory. */
export const worktreeParent = (dir: string): string | null => WORKTREE_DIR.exec(dir)?.[1] ?? null;

export interface AgentProcess {
  name: string;
  preset: LauncherPreset;
  cwd: string;
  /** The project directory it was started for; differs from `cwd` in a worktree. */
  projectPath: string;
  /** Null while running, -1 if tmux has no status; the process stays listed after it exits, until stopped. */
  exitCode: number | null;
  startedAt: number;
}

export interface LauncherOps {
  list_presets: { payload: Record<string, never>; data: { presets: LauncherPreset[] } };
  /** `roomId` and `text` need `worktree`: once the agent joins, the core invites it into that custom room and sends it the text. */
  spawn_agent: {
    payload: { projectId: string; preset: LauncherPreset; worktree?: boolean; roomId?: string; text?: string };
    data: { name: string };
  };
  /** Runs the preset again in the same directory, so a worktree is kept. */
  restart_agent: { payload: { projectId: string; name: string }; data: { name: string } };
  stop_agent: { payload: { name: string }; data: Record<string, never> };
  list_processes: { payload: Record<string, never>; data: { processes: AgentProcess[] } };
  read_output: { payload: { name: string }; data: { output: string } };
}

export type LauncherReply<K extends keyof LauncherOps = keyof LauncherOps> =
  | { ok: true; data: LauncherOps[K]["data"] }
  | { ok: false; code: string; message: string };
