/** `host_invoke` plugin that launches agents; `projectId` is resolved by the core, a client never sends a path. */
export const LAUNCHER_PLUGIN_ID = "launcher";

export const LAUNCHER_PRESETS = ["claude", "opencode", "agy"] as const;
export type LauncherPreset = (typeof LAUNCHER_PRESETS)[number];

export interface AgentProcess {
  name: string;
  preset: LauncherPreset;
  cwd: string;
  /** Null while running; the process stays listed after it exits, until stopped. */
  exitCode: number | null;
  startedAt: number;
}

export interface LauncherOps {
  list_presets: { payload: Record<string, never>; data: { presets: LauncherPreset[] } };
  spawn_agent: { payload: { projectId: string; preset: LauncherPreset }; data: { name: string } };
  stop_agent: { payload: { name: string }; data: Record<string, never> };
  list_processes: { payload: Record<string, never>; data: { processes: AgentProcess[] } };
  read_output: { payload: { name: string }; data: { output: string } };
}

export type LauncherReply<K extends keyof LauncherOps = keyof LauncherOps> =
  | { ok: true; data: LauncherOps[K]["data"] }
  | { ok: false; code: string; message: string };
