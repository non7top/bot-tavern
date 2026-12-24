import type { Room } from "@bot-tavern/protocol";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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

function RoomHeader({ room, onMention }: { room: Room; onMention(handle: string): void }) {
  const [max, setMax] = useState(String(room.maxAutoTurns));
  return (
    <header className="room-header">
      <div>
        <h1>{room.title}</h1>
        <div className="path">{room.id}</div>
      </div>
      <div className="peers">
        {room.peers.map((peer) => (
          <span key={peer.handle} className={`peer ${peer.status}${peer.muted ? " muted" : ""}`}>
            <i className="dot" />
            <AgentIcon peer={peer} />
            <button type="button" className="name" title={`Address @${peer.handle}`} onClick={() => onMention(peer.handle)}>
              @{peer.handle}
            </button>
            <button type="button" title={peer.muted ? "Unmute" : "Mute"} onClick={() => store.mute(room.id, peer.handle, !peer.muted)}>
              {peer.muted ? "unmute" : "mute"}
            </button>
          </span>
        ))}
        {room.peers.length === 0 && <span className="empty">No agents are running in this directory.</span>}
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
      </div>
    </header>
  );
}

export function App() {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [settings, setSettings] = useState<{ settings: Settings; problem: string | null } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const composer = useRef<ComposerHandle>(null);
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

  const withAgents = state.rooms.filter((r) => r.peers.length > 0);
  const withoutAgents = state.rooms.filter((r) => r.peers.length === 0);
  const roomButton = (r: Room) => {
    const unread = state.unread[r.id] ?? 0;
    return (
      <button
        type="button"
        key={r.id}
        className={`room${r.id === selected ? " active" : ""}${r.peers.length === 0 ? " idle" : ""}${unread > 0 ? " unread" : ""}`}
        onClick={() => store.select(r.id)}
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
  const unassigned = state.messages[UNASSIGNED] ?? [];
  const unassignedUnread = state.unread[UNASSIGNED] ?? 0;
  const messages = selected === null ? [] : (state.messages[selected] ?? []);

  return (
    <div className="app">
      <aside className="sidebar">
        <nav>
          {withAgents.map(roomButton)}
          {withoutAgents.length > 0 && <div className="nav-group">No agents running</div>}
          {withoutAgents.map(roomButton)}
          {unassigned.length > 0 && (
            <button
              type="button"
              className={`room unassigned${selected === UNASSIGNED ? " active" : ""}${unassignedUnread > 0 ? " unread" : ""}`}
              onClick={() => store.select(UNASSIGNED)}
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
        {room && <RoomHeader key={room.id} room={room} onMention={mention} />}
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
            />
            {room && <Composer ref={composer} handles={room.peers.map((p) => p.handle)} onSend={(text) => store.send(room.id, text)} />}
          </>
        )}
      </main>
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
