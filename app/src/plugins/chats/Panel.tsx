import { createContext, useContext, useRef } from "react";
import type { AppState } from "../../renderer/state.js";
import { isChatConnected, UNASSIGNED } from "../../renderer/state.js";
import { PAGE, type Store } from "../../renderer/store.js";
import type { PluginPanelProps } from "../index.js";
import { Composer, type ComposerHandle } from "./Composer.js";
import { Feed } from "./Feed.js";
import { RoomHeader } from "./RoomHeader.js";

export interface ChatsBridge {
  state: AppState;
  store: Store;
}

const ChatsBridgeContext = createContext<ChatsBridge | null>(null);

export const ChatsBridgeProvider = ChatsBridgeContext.Provider;

export function ChatsPanel({ context }: PluginPanelProps) {
  const bridge = useContext(ChatsBridgeContext);
  const composer = useRef<ComposerHandle>(null);

  if (!bridge) {
    return <div className="placeholder">Chat plugin is waiting for store context.</div>;
  }

  const { state, store } = bridge;
  const connected = isChatConnected(state);
  const selected = state.selected;
  const mention = (handle: string) => composer.current?.mention(handle);

  if (selected === UNASSIGNED) {
    const messages = state.messages[UNASSIGNED] ?? [];
    return (
      <>
        <header className="room-header">
          <h1>Unassigned messages</h1>
        </header>
        <Feed
          key={UNASSIGNED}
          messages={messages}
          outbox={state.outbox.filter((e) => e.roomId === UNASSIGNED)}
          connected={connected}
          onRetry={(id) => void store.retry(id)}
          onDiscard={store.discard}
          peers={[]}
          roomId={null}
          onResolve={(id, action, roomId, handle) => store.resolve(id, action, roomId, handle)}
          onReact={(id, emoji) => store.react(id, emoji)}
        />
      </>
    );
  }

  const availableRooms = context?.project ? context.rooms : state.rooms;
  const room = availableRooms.find((r) => r.id === selected) ?? (context?.project ? (availableRooms[0] ?? null) : null);

  if (!room) {
    const text =
      state.connection.state !== "connected"
        ? "Not connected to Core."
        : !connected
          ? "Waiting for chat connection."
          : context?.project
            ? `No active room for ${context.project.title} yet. Start an agent in ${context.project.path} or create a room.`
            : "Start an agent in a project directory to open a room.";
    return <div className="placeholder">{text}</div>;
  }

  const invitable = state.rooms.filter((r) => r.id !== room.id).flatMap((r) => r.peers.map((peer) => ({ peer, from: r.title })));
  const messages = state.messages[room.id] ?? [];

  return (
    <>
      <RoomHeader
        key={`header:${room.id}`}
        room={room}
        invitable={invitable}
        onMention={mention}
        onRename={(roomId, title) => store.renameRoom(roomId, title)}
        onMute={(roomId, handle, muted) => store.mute(roomId, handle, muted)}
        onRemovePeer={(roomId, handle) => store.removePeer(roomId, handle)}
        onInvite={(roomId, sessionId) => store.invite(roomId, sessionId)}
        onSetDefaultResponder={(roomId, handle) => store.setDefaultResponder(roomId, handle)}
        onResume={(roomId) => store.resume(roomId)}
        onSetAutoTurns={(roomId, max) => store.setAutoTurns(roomId, max)}
        onCloseRoom={(roomId) => store.closeRoom(roomId)}
      />
      <Feed
        key={`feed:${room.id}`}
        messages={messages}
        outbox={state.outbox.filter((e) => e.roomId === room.id)}
        connected={connected}
        onRetry={(id) => void store.retry(id)}
        onDiscard={store.discard}
        peers={room.peers}
        roomId={room.id}
        onMention={mention}
        onLoadOlder={() => store.loadOlder(room.id)}
        pageSize={PAGE}
        onResolve={(id, action, roomId, handle) => store.resolve(id, action, roomId, handle)}
        onReact={(id, emoji) => store.react(id, emoji)}
      />
      <Composer
        ref={composer}
        roomId={room.id}
        handles={room.peers.map((p) => p.handle)}
        onSend={(text) => store.send(room.id, text)}
      />
    </>
  );
}
