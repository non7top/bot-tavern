import type { Project, Room } from "@bot-tavern/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChatsBridgeProvider } from "../plugins/chats/Panel.js";
import { createPluginContext, PLUGINS } from "../plugins/index.js";
import { MainView, resolveMainTabs } from "./mainView.js";
import { DEFAULT_CAPABILITIES, initialState, UNASSIGNED } from "./state.js";
import type { Store } from "./store.js";

const project: Project = {
  id: "p1",
  title: "Bot Tavern",
  path: "/work/bot-tavern",
  machine: "local",
  archived: false,
  createdAt: 0,
};

const standaloneRoom: Room = {
  id: "/work/other",
  title: "other",
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 0,
};

const chatsPlugin = PLUGINS.find((p) => p.id === "chats");
const asgPlugin = PLUGINS.find((p) => p.id === "asg");

function renderMainView({
  projects = [] as Project[],
  selectedProjectId = null as string | null,
  rooms = [standaloneRoom],
  selected = standaloneRoom.id as string | null,
  projectTabId = "chats",
  projectPlugins = PLUGINS,
}: {
  projects?: Project[];
  selectedProjectId?: string | null;
  rooms?: Room[];
  selected?: string | null;
  projectTabId?: string;
  projectPlugins?: typeof PLUGINS;
} = {}) {
  const state = {
    ...initialState,
    connection: { state: "connected" as const },
    capabilities: { ...DEFAULT_CAPABILITIES, projects: true, pluginData: true, chat: true, hostRunner: true },
    projects,
    selectedProjectId,
    rooms,
    selected,
  };
  const store = { getState: () => state } as unknown as Store;
  const selectedRoom = rooms.find((r) => r.id === selected) ?? null;
  const viewingStandaloneRoom = selectedRoom !== null && !selectedRoom.projectId;
  const tabs = resolveMainTabs({
    projectPlugins,
    chatsPlugin,
    projectTabId,
    viewingStandaloneRoom,
    isUnassigned: selected === UNASSIGNED,
  });
  return renderToStaticMarkup(
    <ChatsBridgeProvider value={{ state, store }}>
      <MainView
        connected
        hasSelectedProject={selectedProjectId !== null}
        tabs={tabs}
        activeGlobalPlugin={null}
        rooms={rooms}
        onSelectProjectTab={vi.fn()}
        buildContext={(plugin) =>
          createPluginContext({
            plugin,
            store,
            invokeHost: async () => ({ ok: true, data: { sessions: [] }, nextCursor: null, warnings: [] }),
            openPlugin: vi.fn(),
          })
        }
      />
    </ChatsBridgeProvider>,
  );
}

describe("MainView", () => {
  it("keeps plugin tabs visible for standalone rooms when no projects exist and opens Session search globally", () => {
    const chatHtml = renderMainView({ projectTabId: "chats" });
    expect(chatHtml).toContain('role="tablist"');
    expect(chatHtml).toContain("Chats");
    expect(chatHtml).toContain("Session search");
    expect(chatHtml).toContain("<h1>other</h1>");

    const asgHtml = renderMainView({ projectTabId: "asg" });
    expect(asgHtml).toContain('role="tablist"');
    expect(asgHtml).toContain("<h1>Session search</h1>");
    // Unscoped global search has no project filter toggle even if a project exists elsewhere.
    expect(asgHtml).not.toContain("All projects");
  });

  it("keeps plugin tabs reachable from Unassigned", () => {
    const unassignedChat = renderMainView({ selected: UNASSIGNED, projectTabId: "chats" });
    expect(unassignedChat).toContain("<h1>Unassigned messages</h1>");
    expect(unassignedChat).toContain("Session search");

    const unassignedAsg = renderMainView({ selected: UNASSIGNED, projectTabId: "asg" });
    expect(unassignedAsg).toContain("<h1>Session search</h1>");
  });

  it("scopes Session search to the selected project when viewing a project", () => {
    const html = renderMainView({
      projects: [project],
      selectedProjectId: project.id,
      rooms: [],
      selected: null,
      projectTabId: "asg",
    });
    expect(html).toContain("<h1>Session search</h1>");
    expect(html).toContain("All projects");
  });

  it("keeps standalone chat views available even when Chats is unchecked in Plugins", () => {
    const onlyAsg = asgPlugin ? [asgPlugin] : [];
    const html = renderMainView({ projectPlugins: onlyAsg, projectTabId: "chats" });
    expect(html).toContain("<h1>other</h1>");
    expect(html).toContain("Session search");
  });
});
