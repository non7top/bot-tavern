import type { ChatMessage, Project, Room } from "@bot-tavern/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_CAPABILITIES, initialState, UNASSIGNED } from "../../renderer/state.js";
import type { Store } from "../../renderer/store.js";
import { createPluginContext } from "../index.js";
import { ChatsBridgeProvider, ChatsPanel } from "./Panel.js";

const project: Project = {
  id: "p1",
  title: "Project One",
  path: "/work/p1",
  machine: "local",
  archived: false,
  createdAt: 0,
};

const room: Room = {
  id: "/work/p1",
  title: "p1",
  projectId: "p1",
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 0,
};

const message: ChatMessage = {
  id: "m1",
  roomId: "/work/p1",
  sender: { handle: "alpha", name: "alpha", sessionId: "s1", trust: "verified" },
  target: "all",
  content: "hello from alpha",
  rawText: "hello from alpha",
  state: "routed",
  consensus: false,
  deliveries: [],
  createdAt: 1000,
};

describe("ChatsPanel", () => {
  it("renders RoomHeader, Feed, and Composer for a project room", () => {
    const state = {
      ...initialState,
      connection: { state: "connected" as const },
      capabilities: { ...DEFAULT_CAPABILITIES, projects: true, pluginData: true, chat: true },
      projects: [project],
      selectedProjectId: "p1",
      rooms: [room],
      selected: "/work/p1",
      messages: { "/work/p1": [message] },
    };
    const store = { getState: () => state } as unknown as Store;
    const context = createPluginContext({
      plugin: { id: "chats", scope: "project" },
      store,
      invokeHost: async () => ({}),
      openPlugin: () => undefined,
    });

    const html = renderToStaticMarkup(
      <ChatsBridgeProvider value={{ state, store }}>
        <ChatsPanel context={context} />
      </ChatsBridgeProvider>,
    );
    expect(html).toContain("<h1>p1</h1>");
    expect(html).toContain("hello from alpha");
    expect(html).toContain("Send");
  });

  it("renders Unassigned messages when selected", () => {
    const state = {
      ...initialState,
      connection: { state: "connected" as const },
      selected: UNASSIGNED,
      messages: { [UNASSIGNED]: [{ ...message, roomId: "", state: "quarantined" as const }] },
    };
    const store = { getState: () => state } as unknown as Store;
    const html = renderToStaticMarkup(
      <ChatsBridgeProvider value={{ state, store }}>
        <ChatsPanel />
      </ChatsBridgeProvider>,
    );
    expect(html).toContain("<h1>Unassigned messages</h1>");
    expect(html).toContain("hello from alpha");
  });

  it("shows empty project prompt instead of leaking another project's room", () => {
    const emptyProj: Project = { ...project, id: "p2", title: "Empty Proj", path: "/work/p2" };
    const state = {
      ...initialState,
      connection: { state: "connected" as const },
      capabilities: { ...DEFAULT_CAPABILITIES, projects: true, chat: true },
      projects: [project, emptyProj],
      selectedProjectId: "p2",
      rooms: [room],
      selected: "/work/p1",
    };
    const store = { getState: () => state } as unknown as Store;
    const context = createPluginContext({
      plugin: { id: "chats", scope: "project" },
      store,
      invokeHost: async () => ({}),
      openPlugin: () => undefined,
    });

    const html = renderToStaticMarkup(
      <ChatsBridgeProvider value={{ state, store }}>
        <ChatsPanel context={context} />
      </ChatsBridgeProvider>,
    );
    expect(html).toContain("Empty Proj");
    expect(html).not.toContain("<h1>p1</h1>");
  });

  it("shows queued outbox as waiting when Core is up but downstream chat link is offline", () => {
    const state = {
      ...initialState,
      connection: { state: "connected" as const },
      capabilities: { ...DEFAULT_CAPABILITIES, projects: true, chat: true },
      chatStates: { local: { machine: "local", state: "connecting" as const } },
      projects: [project],
      selectedProjectId: "p1",
      rooms: [room],
      selected: "/work/p1",
      outbox: [{ id: "q1", roomId: "/work/p1", text: "queued msg", createdAt: 10, error: null }],
    };
    const store = { getState: () => state } as unknown as Store;
    const context = createPluginContext({
      plugin: { id: "chats", scope: "project" },
      store,
      invokeHost: async () => ({}),
      openPlugin: () => undefined,
    });

    const html = renderToStaticMarkup(
      <ChatsBridgeProvider value={{ state, store }}>
        <ChatsPanel context={context} />
      </ChatsBridgeProvider>,
    );
    expect(html).toContain("queued msg");
    expect(html).toContain("queued, sends when the hub is back");
  });
});
