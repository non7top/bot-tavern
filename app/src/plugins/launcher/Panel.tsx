import { type AgentProcess, LAUNCHER_PRESETS, type LauncherOps, type LauncherPreset, type LauncherReply } from "@bot-tavern/protocol";
import { useEffect, useRef, useState } from "react";
import type { PluginPanelProps } from "../index.js";

const REFRESH_MS = 5000;

export function LauncherPanel({ context }: PluginPanelProps) {
  const [processes, setProcesses] = useState<AgentProcess[]>([]);
  const [output, setOutput] = useState<{ name: string; text: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [worktree, setWorktree] = useState(false);
  const [roomId, setRoomId] = useState("");
  const latest = useRef(context);
  latest.current = context;

  const project = context?.project ?? null;
  const enabled = context?.capabilities.launcher ?? false;
  const rooms = (context?.rooms ?? []).filter((r) => r.custom);

  /** Null when the call failed (the reason is shown) or the user has moved to another project meanwhile. */
  const run = async <K extends keyof LauncherOps>(op: K, payload: LauncherOps[K]["payload"]) => {
    const current = latest.current;
    if (!current?.project) {
      return null;
    }
    const { id, machine } = current.project;
    const stale = () => latest.current?.project?.id !== id;
    try {
      const reply = await current.invokeHost<LauncherReply<K>>(op, { ...payload, machine });
      if (stale()) {
        return null;
      }
      if (!reply.ok) {
        setProblem(reply.message);
        return null;
      }
      return reply.data;
    } catch (error) {
      if (!stale()) {
        setProblem((error as Error).message);
      }
      return null;
    }
  };

  const refresh = async () => {
    const data = await run("list_processes", {});
    if (data) {
      setProcesses(data.processes.filter((p) => p.projectPath === latest.current?.project?.path));
    }
  };

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    await action();
    await refresh();
    setBusy(false);
  };

  const start = (preset: LauncherPreset) => {
    const target = rooms.some((r) => r.id === roomId) ? { roomId } : {};
    return run("spawn_agent", { projectId: project?.id ?? "", preset, ...(worktree ? { worktree, ...target } : {}) });
  };

  const show = async (name: string) => {
    const data = await run("read_output", { name });
    if (data) {
      setOutput({ name, text: data.output });
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: restarts on a project or permission change only
  useEffect(() => {
    setProcesses([]);
    setOutput(null);
    setProblem(null);
    setRoomId("");
    if (!enabled || !project) {
      return;
    }
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [project?.id, enabled]);

  return (
    <section className="asg">
      <header className="room-header">
        <h1>Agents</h1>
        {enabled &&
          project &&
          LAUNCHER_PRESETS.map((preset) => (
            <button key={preset} type="button" disabled={busy} onClick={() => void act(() => start(preset))}>
              Start {preset}
            </button>
          ))}
        {enabled && project && (
          <label>
            <input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} /> New git worktree
          </label>
        )}
        {enabled && project && worktree && rooms.length > 0 && (
          <label>
            Room{" "}
            <select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">its own</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      <div className="asg-body">
        {!enabled && (
          <p className="hint">
            Starting agents is off. Turn on "Let this app start agents" under Connection; a separate Core needs --allow-spawn. It is not available
            over a network port by default.
          </p>
        )}
        {enabled && !project && <p className="hint">Select a project.</p>}
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {enabled && project && processes.length === 0 && <p className="hint">No agents started from here are running in this project.</p>}
        {processes.map((p) => (
          <div key={p.name} className="asg-item">
            <strong>
              {p.preset} - {p.exitCode === null ? "running" : p.exitCode < 0 ? "exited" : `exited with ${p.exitCode}`}
            </strong>
            <small>
              started {new Date(p.startedAt).toLocaleString()} - tmux attach -t {p.name}
            </small>
            {p.cwd !== p.projectPath && (
              <small>
                worktree {p.cwd} (branch bt/{p.name}), kept after Stop
              </small>
            )}
            <div className="buttons">
              <button type="button" disabled={busy} onClick={() => void show(p.name)}>
                Output
              </button>
              <button type="button" disabled={busy} onClick={() => void act(() => run("stop_agent", { name: p.name }))}>
                Stop
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act(() => run("restart_agent", { projectId: project?.id ?? "", name: p.name }))}
              >
                Restart
              </button>
            </div>
            {output?.name === p.name && <pre className="asg-text">{output.text || "(no output)"}</pre>}
          </div>
        ))}
      </div>
    </section>
  );
}
