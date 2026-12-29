// @vitest-environment jsdom
import type { PluginDataEntry } from "@bot-tavern/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_CAPABILITIES } from "../../renderer/state.js";
import type { PluginContext } from "../index.js";
import { KanbanPanel } from "./Panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup = () => {};
afterEach(() => act(async () => cleanup()));

async function setup(data?: unknown, launcher = false) {
  let entry: PluginDataEntry | null = data === undefined ? null : { pluginId: "kanban", projectId: "p1", revision: 3, data, updatedAt: 0 };
  const save = vi.fn(async (next: unknown, revision?: number) => {
    entry = { pluginId: "kanban", projectId: "p1", revision: (revision ?? 0) + 1, data: next, updatedAt: 0 };
    return entry;
  });
  const call = vi.fn(async () => ({ messageId: "m1" }));
  const invokeHost = vi.fn(async () => ({ ok: true, data: { name: "bt_claude_00000001" } }));
  const context = {
    project: { id: "p1", title: "demo", path: "/work/demo", machine: "wsl", archived: false, createdAt: 0 },
    capabilities: { ...DEFAULT_CAPABILITIES, pluginData: true, launcher },
    invokeHost,
    rooms: [{ id: "/work/demo", title: "demo", machine: "wsl" }],
    pluginData: { get: () => entry, load: async () => entry, save },
    call,
  } as unknown as PluginContext;
  const container = document.createElement("div");
  // A form in a detached tree cannot be submitted.
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  const render = () => act(async () => root.render(<KanbanPanel context={{ ...context }} />));
  const click = async (label: string) => {
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)?.click());
    await render();
  };
  await render();
  return { container, save, call, invokeHost, click, render };
}

it("moves and sends cards, keeping what it cannot show", async () => {
  const odd = { somethingElse: true };
  const card = { id: "c1", title: "fix login", notes: "see the log", column: "todo", owner: "alpha" };
  const { container, save, call, click, render } = await setup({ cards: [card, odd] });

  const column = container.querySelector("select") as HTMLSelectElement;
  await act(async () => {
    column.value = "review";
    column.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await render();
  expect(save).toHaveBeenLastCalledWith({ cards: [{ ...card, column: "review" }, odd] }, 3);
  expect(container.querySelector('[aria-label="Review"]')?.textContent).toContain("fix login");

  await click("Send to chat");
  expect(call).toHaveBeenCalledWith("send_message", { roomId: "/work/demo", text: "[card c1] fix login\n\nsee the log", machine: "wsl" });
});

it("adds a card to an empty board and reports a refused save", async () => {
  const { container, save, render } = await setup();
  const type = async (text: string) => {
    const input = container.querySelector("input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector("form")?.requestSubmit());
    await render();
  };

  await type("write docs");
  expect(save).toHaveBeenLastCalledWith({ cards: [{ id: expect.any(String), title: "write docs", notes: "", column: "todo" }] }, 0);

  save.mockRejectedValueOnce(new Error("revision mismatch"));
  await type("second");
  expect(container.textContent).toContain("Not saved: revision mismatch");
  expect(container.querySelector("input")?.value).toBe("second");
});

it("starts an agent for a card in a worktree and moves the card", async () => {
  const card = { id: "c1", title: "fix login", notes: "", column: "todo" };
  const { container, save, invokeHost, render } = await setup({ cards: [card] }, true);
  const start = container.querySelector('[aria-label="Start agent"]') as HTMLSelectElement;
  await act(async () => {
    start.value = "claude";
    start.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await render();
  expect(invokeHost).toHaveBeenCalledWith("spawn_agent", {
    projectId: "p1",
    preset: "claude",
    worktree: true,
    text: "[card c1] fix login",
    machine: "wsl",
  });
  expect(save).toHaveBeenLastCalledWith({ cards: [{ ...card, column: "in_progress" }] }, 3);
  expect(container.textContent).toContain("tmux attach -t bt_claude_00000001");
});

it("leaves data it cannot read alone", async () => {
  const { container, save } = await setup("not a board");
  expect(container.textContent).toContain("left as it is");
  expect(container.querySelector("form")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
