import { MAX_ROOM_TITLE_LENGTH, mixedProjects, type PeerInfo, type Room } from "@bot-tavern/protocol";
import { type DragEvent, useEffect, useRef, useState, type ReactNode, useSyncExternalStore } from "react";
import { loadEnabled, PLUGINS, saveEnabled } from "../plugins/index.js";
import { PluginsDialog } from "../plugins/PluginsDialog.js";
import type { AppInfo } from "../shared/ipc.js";
import type { Settings } from "../shared/settings.js";
import { aboutLines, windowTitle } from "./about.js";
import { Composer, type ComposerHandle } from "./Composer.js";
import { AgentIcon, Feed } from "./Feed.js";
import { RulesDialog } from "./Rules.js";
import { SettingsDialog } from "./Settings.js";
import { totalUnread, UNASSIGNED } from "./state.js";
import { createStore, PAGE } from "./store.js";

const store = createStore(window.tavern, window.localStorage);

interface Invitable {
  peer: PeerInfo;
  from: string;
}

const PEER_DRAG = "application/x-tavern-peer";

const dragPeer = (peer: PeerInfo) => (event: DragEvent) => {
  event.dataTransfer.setData(PEER_DRAG, peer.sessionId);
  event.dataTransfer.effectAllowed = "move";
};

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

function NewRoom() {
  const [title, setTitle] = useState<string | null>(null);
  if (title === null) {
    return (
      <button type="button" className="new-room" onClick={() => setTitle("")}>
        New room
      </button>
    );
  }
  return (
    <form
      className="new-room"
      onSubmit={(event) => {
        event.preventDefault();
        // The store shows the reason; the typed name stays for another try.
        store.createRoom(title).then(
          () => setTitle(null),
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

function RoomTitle({ room }: { room: Room }) {
  const [title, setTitle] = useState<string | null>(null);
  if (title === null) {
    return (
      <div className="room-name">
        <h1>{room.title}</h1>
        <button type="button" onClick={() => setTitle(room.title)}>
          Rename
        </button>
      </div>
    );
  }
  return (
    <form
      className="room-name"
      onSubmit={(event) => {
        event.preventDefault();
        store.renameRoom(room.id, title).then(
          () => setTitle(null),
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
        Save
      </button>
      <button type="button" onClick={() => setTitle(null)}>
        Cancel
      </button>
    </form>
  );
}

function RoomHeader({ room, invitable, onMention }: { room: Room; invitable: Invitable[]; onMention(handle: string): void }) {
  const [max, setMax] = useState(String(room.maxAutoTurns));
  const mixed = mixedProjects(room.peers);
  return (
    <header className="room-header">
      <div>
        <RoomTitle room={room} />
        <div className="path">{room.custom ? "Custom room" : room.id}</div>
      </div>
      <div className="peers">
        {room.peers.map((peer) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: drag source only; the invite list does the same by keyboard
          <span key={peer.handle} draggable onDragStart={dragPeer(peer)} className={`peer ${peer.status}${peer.muted ? " muted" : ""}`}>
            <i className="dot" />
            <AgentIcon peer={peer} />
            <button type="button" className="name" title={`Address @${peer.handle}`} onClick={() => onMention(peer.handle)}>
              @{peer.handle}
            </button>
            {mixed && <span className="project">{peer.project}</span>}
            <button type="button" title={peer.muted ? "Unmute" : "Mute"} onClick={() => store.mute(room.id, peer.handle, !peer.muted)}>
              {peer.muted ? "unmute" : "mute"}
            </button>
            {peer.invited && (
              <button type="button" title="Send back to its directory's room" onClick={() => store.removePeer(room.id, peer.handle)}>
                remove
              </button>
            )}
          </span>
        ))}
        {room.peers.length === 0 && (
          <span className="empty">{room.custom ? "No agents here yet." : "No agents are running in this directory."}</span>
        )}
        {invitable.length > 0 && (
          <select aria-label="Invite an agent" value="" onChange={(event) => store.invite(room.id, event.target.value)}>
            <option value="">Invite an agent...</option>
            {invitable.map(({ peer, from }) => (
              <option key={peer.sessionId} value={peer.sessionId}>
                @{peer.handle} ({peer.agent}) from {from}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="controls">
        <label>
          Answers plain messages
          <select value={room.defaultResponder ?? ""} onChange={(event) => store.setDefaultResponder(room.id, event.target.value || null)}>
            <option value="">everyone</option>
            {room.peers.map((peer) => (
              <option key={peer.handle} value={peer.handle}>
                @{peer.handle}
              </option>
            ))}
          </select>
        </label>
        <span className={room.paused ? "turns paused" : "turns"}>
          {room.paused ? "Paused" : `${room.remainingTurns} of ${room.maxAutoTurns} auto turns`}
        </span>
        <button type="button" onClick={() => store.resume(room.id)}>
          {room.paused ? "Resume" : "Reset turns"}
        </button>
        <input aria-label="Auto turns" className="turns-input" value={max} onChange={(event) => setMax(event.target.value)} />
        <button type="button" onClick={() => store.setAutoTurns(room.id, Number(max))}>
          Set
        </button>
        {room.custom && (
          <button
            type="button"
            onClick={() => window.confirm(`Close "${room.title}"? Its agents go back to their directory rooms.`) && store.closeRoom(room.id)}
          >
            Close room
          </button>
        )}
      </div>
    </header>
  );
}

export function App() {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [settings, setSettings] = useState<{ settings: Settings; problem: string | null } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showPlugins, setShowPlugins] = useState(false);
  const [enabled, setEnabled] = useState(() => loadEnabled(window.localStorage));
  const [openPluginId, setOpenPluginId] = useState<string | null>(null);
  const plugin = PLUGINS.find((p) => p.id === openPluginId && enabled.includes(p.id)) ?? null;
  const [info, setInfo] = useState<AppInfo | null>(null);
  const composer = useRef<ComposerHandle>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const mention = (handle: string) => composer.current?.mention(handle);

  useEffect(() => {
    void window.tavern.getInfo().then(setInfo);
    void window.tavern.getSettings().then((loaded) => {
      setSettings(loaded);
      setShowSettings(loaded.problem !== null);
    });
  }, []);

  const connected = state.connection.state === "connected";
  const about = aboutLines(info, state.connection.hubVersion, connected);
  const unreadTotal = totalUnread(state.unread);
  const room = state.rooms.find((r) => r.id === state.selected) ?? null;
  const selected = state.selected;

  useEffect(() => {
    if (info || unreadTotal > 0) {
      document.title = windowTitle(info, unreadTotal);
    }
  }, [info, unreadTotal]);

  // Not keyed on `connected`: the store's catch-up reloads the rooms after a reconnect and counts what was missed as unread.
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads when the room changes only
  useEffect(() => {
    if (connected && selected && selected !== UNASSIGNED) {
      store.loadHistory(selected).catch(() => undefined);
    }
  }, [selected]);

  const custom = state.rooms.filter((r) => r.custom);
  const withAgents = state.rooms.filter((r) => !r.custom && r.peers.length > 0);
  const withoutAgents = state.rooms.filter((r) => !r.custom && r.peers.length === 0);
  const invitable = state.rooms.filter((r) => r.id !== selected).flatMap((r) => r.peers.map((peer) => ({ peer, from: r.title })));
  /** A click opens the member list; a second click on the open, selected room folds it. */
  const openRoom = (r: Room) => {
    const next = new Set(unfolded);
    if (r.id === selected && next.has(r.id)) {
      next.delete(r.id);
    } else {
      next.add(r.id);
    }
    setUnfolded(next);
    setOpenPluginId(null);
    store.select(r.id);
  };
  const roomButton = (r: Room) => {
    const unread = state.unread[r.id] ?? 0;
    return (
      <button
        type="button"
        className={`room${r.id === selected && !plugin ? " active" : ""}${r.peers.length === 0 ? " idle" : ""}${unread > 0 ? " unread" : ""}`}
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
          {r.peers.map((peer) => (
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
  const messages = selected === null ? [] : (state.messages[selected] ?? []);

  return (
    <div className="app">
      <aside className="sidebar">
        <nav>
          {connected && <NewRoom />}
          {custom.length > 0 && <div className="nav-group">Custom rooms</div>}
          {custom.map(roomEntry)}
          {custom.length > 0 && withAgents.length > 0 && <div className="nav-group">Directories</div>}
          {withAgents.map(roomEntry)}
          {withoutAgents.length > 0 && <div className="nav-group">No agents running</div>}
          {withoutAgents.map(roomEntry)}
          {unassigned.length > 0 && (
            <button
              type="button"
              className={`room unassigned${selected === UNASSIGNED && !plugin ? " active" : ""}${unassignedUnread > 0 ? " unread" : ""}`}
              onClick={() => {
                setOpenPluginId(null);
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
          {enabled.length > 0 && <div className="nav-group">Plugins</div>}
          {PLUGINS.filter((p) => enabled.includes(p.id)).map((p) => (
            <button type="button" key={p.id} className={`room${p.id === plugin?.id ? " active" : ""}`} onClick={() => setOpenPluginId(p.id)}>
              {p.title}
            </button>
          ))}
        </nav>
        <div className={`connection ${state.connection.state}`}>
          <span>{state.connection.state}</span>
          {state.connection.detail && <small>{state.connection.detail}</small>}
          <button type="button" onClick={() => setShowSettings(true)}>
            Connection
          </button>
          <button type="button" disabled={!connected} onClick={() => setShowRules(true)}>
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
        {plugin ? (
          <plugin.Panel />
        ) : (
          <>
          {room && <RoomHeader key={room.id} room={room} invitable={invitable} onMention={mention} />}
          {selected === UNASSIGNED && <header className="room-header"><h1>Unassigned messages</h1></header>}
          {selected === null && <div className="placeholder">{connected ? "Start an agent in a project directory to open a room." : "Not connected to a hub."}</div>}
          {selected !== null && (
            <>
              <Feed
                key={selected}
                messages={messages}
                outbox={state.outbox.filter((e) => e.roomId === selected)}
                connected={connected}
                onRetry={(id) => void store.retry(id)}
                onDiscard={store.discard}
                peers={room?.peers ?? []}
                roomId={room?.id ?? null}
                onMention={room ? mention : undefined}
                onLoadOlder={room ? () => store.loadOlder(room.id) : undefined}
                pageSize={PAGE}
                onResolve={(id, action, roomId, handle) => store.resolve(id, action, roomId, handle)}
                onReact={(id, emoji) => store.react(id, emoji)}
              />
              {room && <Composer ref={composer} roomId={room.id} handles={room.peers.map((p) => p.handle)} onSend={(text) => store.send(room.id, text)} />}
            </>
          )}
          </>
        )}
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
