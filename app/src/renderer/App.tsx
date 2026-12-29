import { MAX_PROJECT_TITLE_LENGTH, MAX_ROOM_TITLE_LENGTH, mixedProjects, type PeerInfo, type Project, type Room } from "@bot-tavern/protocol";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { ChatsBridgeProvider } from "../plugins/chats/Panel.js";
import { AgentIcon } from "../plugins/chats/Feed.js";
import { dragPeer, PEER_DRAG } from "../plugins/chats/RoomHeader.js";
import { createPluginContext, loadEnabled, PLUGINS, saveEnabled } from "../plugins/index.js";
import { PluginsDialog } from "../plugins/PluginsDialog.js";
import type { AppInfo } from "../shared/ipc.js";
import type { Settings } from "../shared/settings.js";
import { aboutLines, connectionView, loadSelectedHistory, windowTitle } from "./about.js";
import { MainView, resolveMainTabs } from "./mainView.js";
import { RulesDialog } from "./Rules.js";
import { SettingsDialog } from "./Settings.js";
import { isChatConnected, totalUnread, UNASSIGNED } from "./state.js";
import { createStore } from "./store.js";

const store = createStore(window.tavern, window.localStorage);

function DropRoom({ roomId, children }: { roomId: string; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target only; the invite list does the same by keyboard
    <div
      className={over ? "drop-room over" : "drop-room"}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(PEER_DRAG)) {
          event.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const sessionId = event.dataTransfer.getData(PEER_DRAG);
        if (sessionId) {
          // The store shows the reason when the hub refuses.
          store.invite(roomId, sessionId).catch(() => undefined);
        }
      }}
    >
      {children}
    </div>
  );
}

function NewRoom({
  projectId,
  label = "New room",
  onCreated,
}: {
  projectId?: string;
  label?: string;
  onCreated?(): void;
}) {
  const [title, setTitle] = useState<string | null>(null);
  if (title === null) {
    return (
      <button type="button" className={projectId ? "new-project-room" : "new-room"} onClick={() => setTitle("")}>
        {label}
      </button>
    );
  }
  return (
    <form
      className="new-room"
      onSubmit={(event) => {
        event.preventDefault();
        // The store shows the reason; the typed name stays for another try.
        store.createRoom(title, projectId).then(
          () => {
            setTitle(null);
            onCreated?.();
          },
          () => undefined,
        );
      }}
    >
      <input
        aria-label="Room name"
        // biome-ignore lint/a11y/noAutofocus: the field appears because the user asked for it
        autoFocus
        maxLength={MAX_ROOM_TITLE_LENGTH}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setTitle(null)}
      />
      <button type="submit" disabled={title.trim() === ""}>
        Create
      </button>
    </form>
  );
}

function NewProject() {
  const [open, setOpen] = useState(false);
  const [projectPath, setProjectPath] = useState("");
  const [title, setTitle] = useState("");
  if (!open) {
    return (
      <button type="button" className="new-room" onClick={() => setOpen(true)}>
        Add project
      </button>
    );
  }
  return (
    <form
      className="new-project"
      onSubmit={(event) => {
        event.preventDefault();
        store.addProject(projectPath, title.trim() || undefined).then(
          () => {
            setProjectPath("");
            setTitle("");
            setOpen(false);
          },
          () => undefined,
        );
      }}
    >
      <input
        aria-label="Project path"
        placeholder="/path/to/project"
        // biome-ignore lint/a11y/noAutofocus: the field appears because the user asked for it
        autoFocus
        value={projectPath}
        onChange={(event) => setProjectPath(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
      />
      <input
        aria-label="Project title (optional)"
        placeholder="Title (optional)"
        maxLength={MAX_PROJECT_TITLE_LENGTH}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
      />
      <div className="project-form-actions">
        <button type="submit" disabled={projectPath.trim() === ""}>
          Add
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProjectHeader({
  project,
  active,
  unread,
  onSelect,
}: {
  project: Project;
  active: boolean;
  unread: number;
  onSelect(): void;
}) {
  const [editing, setEditing] = useState<{ field: "title" | "path"; value: string } | null>(null);
  if (editing !== null) {
    const { field, value } = editing;
    return (
      <form
        className="project-rename"
        onSubmit={(event) => {
          event.preventDefault();
          (field === "title" ? store.renameProject(project.id, value) : store.moveProject(project.id, value)).then(
            () => setEditing(null),
            () => undefined,
          );
        }}
      >
        <input
          aria-label={field === "title" ? "Project name" : "New project directory"}
          // biome-ignore lint/a11y/noAutofocus: the field appears because the user asked for it
          autoFocus
          maxLength={field === "title" ? MAX_PROJECT_TITLE_LENGTH : undefined}
          value={value}
          onChange={(event) => setEditing({ field, value: event.target.value })}
          onKeyDown={(event) => event.key === "Escape" && setEditing(null)}
        />
        <button type="submit" disabled={value.trim() === ""}>
          Save
        </button>
        <button type="button" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </form>
    );
  }
  return (
    <div className={`project-header${active ? " active" : ""}`}>
      <button type="button" className="project-select" title={project.path} onClick={onSelect}>
        <span className="room-row">
          <span className="room-title">{project.title}</span>
          {unread > 0 && (
            <span className="unread-badge" title={`${unread} unread`}>
              {unread}
            </span>
          )}
        </span>
        <small>{project.path}</small>
      </button>
      <div className="project-actions">
        <button type="button" title="Rename project" onClick={() => setEditing({ field: "title", value: project.title })}>
          Rename
        </button>
        <button type="button" title="The directory was moved" onClick={() => setEditing({ field: "path", value: project.path })}>
          Move
        </button>
        <button
          type="button"
          title="Archive project"
          onClick={() => window.confirm(`Archive "${project.title}"?`) && void store.removeProject(project.id)}
        >
          Archive
        </button>
      </div>
    </div>
  );
}

export function App() {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [settings, setSettings] = useState<{ settings: Settings; problem: string | null } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showPlugins, setShowPlugins] = useState(false);
  const [enabled, setEnabled] = useState(() => loadEnabled(window.localStorage));
  const [projectTabId, setProjectTabId] = useState<string>("chats");
  const [globalPluginId, setGlobalPluginId] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    void window.tavern.getInfo().then(setInfo);
    void window.tavern.getSettings().then((loaded) => {
      setSettings(loaded);
      setShowSettings(loaded.problem !== null);
    });
  }, []);

  const connected = state.connection.state === "connected";
  const chatReady = isChatConnected(state);
  const connView = connectionView(state);
  const about = aboutLines(info, state.connection.hubVersion, connected);
  const unreadTotal = totalUnread(state.unread);
  const selected = state.selected;
  const selectedProject = state.projects.find((p) => p.id === state.selectedProjectId) ?? null;

  const projectPlugins = PLUGINS.filter((p) => p.scope === "project" && enabled.includes(p.id));
  const globalPlugins = PLUGINS.filter((p) => p.scope === "global" && enabled.includes(p.id));
  const activeGlobalPlugin = globalPlugins.find((p) => p.id === globalPluginId) ?? null;

  useEffect(() => {
    if (info || unreadTotal > 0) {
      document.title = windowTitle(info, unreadTotal);
    }
  }, [info, unreadTotal]);

  // Reload room history on first chat connect or room selection (even if live message_created arrived earlier).
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads when chatReady or selected room changes
  useEffect(() => {
    loadSelectedHistory(state, store.loadHistory);
  }, [chatReady, selected]);

  const standaloneCustom = state.rooms.filter((r) => r.custom && !r.projectId);
  const standaloneWithAgents = state.rooms.filter((r) => !r.custom && !r.projectId && r.peers.length > 0);
  const standaloneIdle = state.rooms.filter((r) => !r.custom && !r.projectId && r.peers.length === 0);
  const selectedRoom = state.rooms.find((r) => r.id === selected) ?? null;
  const viewingStandaloneRoom = selectedRoom !== null && !selectedRoom.projectId;
  const chatsPlugin = PLUGINS.find((p) => p.id === "chats") ?? PLUGINS[0];
  const mainTabs = resolveMainTabs({
    projectPlugins,
    chatsPlugin,
    projectTabId,
    viewingStandaloneRoom,
    isUnassigned: selected === UNASSIGNED,
  });
  const activeTabId = mainTabs.active?.id ?? null;

  const openProject = (project: Project) => {
    setGlobalPluginId(null);
    store.selectProject(project.id);
    const projectRooms = state.rooms.filter((r) => r.projectId === project.id);
    if (!projectRooms.some((r) => r.id === selected)) {
      store.select(projectRooms[0]?.id ?? null);
    }
  };

  /** A click opens the member list; a second click on the open, selected room folds it. */
  const openRoom = (r: Room) => {
    const next = new Set(unfolded);
    if (r.id === selected && next.has(r.id)) {
      next.delete(r.id);
    } else {
      next.add(r.id);
    }
    setUnfolded(next);
    setGlobalPluginId(null);
    setProjectTabId("chats");
    if (r.projectId) {
      store.selectProject(r.projectId);
    }
    store.select(r.id);
  };

  const openPlugin = (pluginId: string) => {
    const target = PLUGINS.find((p) => p.id === pluginId && enabled.includes(p.id));
    if (!target) {
      return;
    }
    if (target.scope === "global") {
      setGlobalPluginId(target.id);
    } else {
      setGlobalPluginId(null);
      setProjectTabId(target.id);
    }
  };

  const buildContext = (plugin: (typeof PLUGINS)[number]) =>
    createPluginContext({
      plugin,
      store,
      invokeHost: (id, op, payload) => window.tavern.pluginInvoke(id, op, payload),
      openPlugin,
    });

  const roomButton = (r: Room) => {
    const unread = state.unread[r.id] ?? 0;
    const isActive =
      r.id === selected &&
      !activeGlobalPlugin &&
      activeTabId === "chats" &&
      (!r.projectId || r.projectId === selectedProject?.id);
    return (
      <button
        type="button"
        className={`room${isActive ? " active" : ""}${r.peers.length === 0 ? " idle" : ""}${unread > 0 ? " unread" : ""}`}
        aria-expanded={r.peers.length === 0 ? undefined : unfolded.has(r.id)}
        onClick={() => openRoom(r)}
      >
        <span className="room-row">
          <span className="room-title">{r.title}</span>
          {unread > 0 && (
            <span className="unread-badge" title={`${unread} unread`}>
              {unread}
            </span>
          )}
        </span>
        <small>
          {r.peers.length} agent{r.peers.length === 1 ? "" : "s"}
          {r.paused ? " - paused" : ""}
        </small>
      </button>
    );
  };

  const roomEntry = (r: Room) => (
    <DropRoom key={r.id} roomId={r.id}>
      {roomButton(r)}
      {unfolded.has(r.id) && r.peers.length > 0 && (
        <ul className="members">
          {r.peers.map((peer: PeerInfo) => (
            <li key={peer.handle} draggable onDragStart={dragPeer(peer)} className={`peer ${peer.status}${peer.muted ? " muted" : ""}`}>
              <i className="dot" />
              <AgentIcon peer={peer} />@{peer.handle}
              {mixedProjects(r.peers) && <span className="project">{peer.project}</span>}
            </li>
          ))}
        </ul>
      )}
    </DropRoom>
  );

  const unassigned = state.messages[UNASSIGNED] ?? [];
  const unassignedUnread = state.unread[UNASSIGNED] ?? 0;

  return (
    <div className="app">
      <aside className="sidebar">
        <nav>
          {connected && state.capabilities.projects && <NewProject />}
          {state.projects.length > 0 && <div className="nav-group">Projects</div>}
          {state.projects.map((p) => {
            const projRooms = state.rooms.filter((r) => r.projectId === p.id);
            const projUnread = projRooms.reduce((sum, r) => sum + (state.unread[r.id] ?? 0), 0);
            const isSelected = p.id === selectedProject?.id && !activeGlobalPlugin && selected !== UNASSIGNED && !viewingStandaloneRoom;
            return (
              <div key={p.id} className="project-group">
                <ProjectHeader project={p} active={isSelected} unread={projUnread} onSelect={() => openProject(p)} />
                <div className="project-rooms">
                  {projRooms.map(roomEntry)}
                  {connected && state.capabilities.chat && (
                    <NewRoom
                      projectId={p.id}
                      label="+ Room"
                      onCreated={() => {
                        setGlobalPluginId(null);
                        store.selectProject(p.id);
                        setProjectTabId("chats");
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
          {(standaloneCustom.length > 0 || (connected && state.capabilities.chat)) && <div className="nav-group">Custom rooms</div>}
          {connected && state.capabilities.chat && <NewRoom />}
          {standaloneCustom.map(roomEntry)}
          {standaloneWithAgents.length > 0 && <div className="nav-group">Directories</div>}
          {standaloneWithAgents.map(roomEntry)}
          {standaloneIdle.length > 0 && <div className="nav-group">No agents running</div>}
          {standaloneIdle.map(roomEntry)}
          {unassigned.length > 0 && (
            <button
              type="button"
              className={`room unassigned${selected === UNASSIGNED && !activeGlobalPlugin && activeTabId === "chats" ? " active" : ""}${unassignedUnread > 0 ? " unread" : ""}`}
              onClick={() => {
                setGlobalPluginId(null);
                setProjectTabId("chats");
                store.select(UNASSIGNED);
              }}
            >
              <span className="room-row">
                <span className="room-title">Unassigned</span>
                {unassignedUnread > 0 && (
                  <span className="unread-badge" title={`${unassignedUnread} unread`}>
                    {unassignedUnread}
                  </span>
                )}
              </span>
              <small>{unassigned.length} to review</small>
            </button>
          )}
          {globalPlugins.length > 0 && <div className="nav-group">Plugins</div>}
          {globalPlugins.map((p) => (
            <button
              type="button"
              key={p.id}
              className={`room${p.id === activeGlobalPlugin?.id ? " active" : ""}`}
              onClick={() => setGlobalPluginId(p.id)}
            >
              {p.title}
            </button>
          ))}
        </nav>
        <div className={`connection ${connView.tone}`}>
          <span>{connView.label}</span>
          {connView.detail && <small>{connView.detail}</small>}
          <button type="button" onClick={() => setShowSettings(true)}>
            Connection
          </button>
          <button type="button" disabled={!chatReady} onClick={() => setShowRules(true)}>
            Room settings
          </button>
          <button type="button" onClick={() => setShowPlugins(true)}>
            Plugins
          </button>
        </div>
        <div className="about">
          <div>{about.app}</div>
          <div>{about.hub}</div>
        </div>
      </aside>
      <main>
        {state.error && (
          <div className="error" role="alert">
            {state.error}
            <button type="button" onClick={store.dismissError}>
              Dismiss
            </button>
          </div>
        )}
        <ChatsBridgeProvider value={{ state, store }}>
          <MainView
            connected={connected}
            hasSelectedProject={selectedProject !== null}
            tabs={mainTabs}
            activeGlobalPlugin={activeGlobalPlugin}
            rooms={state.rooms}
            buildContext={buildContext}
            onSelectProjectTab={setProjectTabId}
          />
        </ChatsBridgeProvider>
      </main>
      {showPlugins && (
        <PluginsDialog
          enabled={enabled}
          onChange={(next) => {
            saveEnabled(window.localStorage, next);
            setEnabled(next);
          }}
          onClose={() => setShowPlugins(false)}
        />
      )}
      {showRules && <RulesDialog onClose={() => setShowRules(false)} />}
      {showSettings && settings && (
        <SettingsDialog
          initial={settings.settings}
          problem={settings.problem}
          onSave={async (next) => setSettings({ settings: await window.tavern.setSettings(next), problem: null })}
          onTrust={async (input) => setSettings({ settings: await window.tavern.trustHub(input), problem: null })}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
