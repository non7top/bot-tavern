// @vitest-environment jsdom
import type { AgentProcess } from "@bot-tavern/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_CAPABILITIES } from "../../renderer/state.js";
import type { PluginContext } from "../index.js";
import { LauncherPanel } from "./Panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const process = (name: string, cwd: string, exitCode: number | null = null): AgentProcess => ({
  name,
  preset: "claude",
  cwd,
  projectPath: cwd,
  exitCode,
  startedAt: 0,
});

function setup(launcher: boolean, processes: AgentProcess[] = []) {
  const invokeHost = vi.fn(async (op: string) => ({ ok: true, data: op === "list_processes" ? { processes } : {} }));
  const context = {
    project: { id: "p1", title: "demo", path: "/work/demo", machine: "wsl", archived: false, createdAt: 0 },
    capabilities: { ...DEFAULT_CAPABILITIES, launcher },
    rooms: [],
    invokeHost,
  } as unknown as PluginContext;
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = (label: string) =>
    act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)?.click());
  return { invokeHost, container, root, click, render: () => act(async () => root.render(<LauncherPanel context={context} />)) };
}

let cleanup = () => {};
afterEach(() => act(async () => cleanup()));

it("asks nothing of the host while launching is off", async () => {
  const { invokeHost, container, root, render } = setup(false);
  cleanup = () => root.unmount();
  await render();
  expect(container.textContent).toContain("Starting agents is off");
  expect(container.querySelectorAll("button")).toHaveLength(0);
  expect(invokeHost).not.toHaveBeenCalled();
});

it("lists this project's agents and starts, stops and restarts them on its machine", async () => {
  const { invokeHost, container, root, click, render } = setup(true, [
    process("bt_claude_00000001", "/work/demo", 3),
    process("bt_claude_00000002", "/work/other"),
  ]);
  cleanup = () => root.unmount();
  await render();
  expect(container.textContent).toContain("exited with 3");
  expect(container.textContent).not.toContain("bt_claude_00000002");

  await click("Start opencode");
  expect(invokeHost).toHaveBeenCalledWith("spawn_agent", { projectId: "p1", preset: "opencode", machine: "wsl" });

  invokeHost.mockClear();
  await click("Restart");
  expect(invokeHost).toHaveBeenCalledWith("restart_agent", { projectId: "p1", name: "bt_claude_00000001", machine: "wsl" });

  await act(async () => container.querySelector("input")?.click());
  await click("Start claude");
  expect(invokeHost).toHaveBeenCalledWith("spawn_agent", { projectId: "p1", preset: "claude", worktree: true, machine: "wsl" });
});
