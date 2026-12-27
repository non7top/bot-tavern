// @vitest-environment jsdom
import type { Room } from "@bot-tavern/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { DEFAULT_CAPABILITIES, initialState } from "../../renderer/state.js";
import type { Store } from "../../renderer/store.js";
import { ChatsBridgeProvider, ChatsPanel } from "./Panel.js";

const room = (id: string): Room => ({
  id,
  title: id,
  custom: true,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 0,
});

it("keeps a single room header while switching rooms", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const store = {} as Store;
  const container = document.createElement("div");
  const root = createRoot(container);

  for (const selected of ["one", "two", "one", "two"]) {
    const state = {
      ...initialState,
      connection: { state: "connected" as const },
      capabilities: { ...DEFAULT_CAPABILITIES, chat: true },
      rooms: [room("one"), room("two")],
      selected,
    };
    await act(async () =>
      root.render(
        <ChatsBridgeProvider value={{ state, store }}>
          <ChatsPanel />
        </ChatsBridgeProvider>,
      ),
    );
    expect([...container.querySelectorAll("h1")].map((h) => h.textContent)).toEqual([selected]);
  }

  await act(async () => root.unmount());
});
