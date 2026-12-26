import { MAX_ROOM_TITLE_LENGTH, mixedProjects, type PeerInfo, type Room } from "@bot-tavern/protocol";
import { type DragEvent, useState } from "react";
import { AgentIcon } from "./Feed.js";

export interface InvitablePeer {
  peer: PeerInfo;
  from: string;
}

export const PEER_DRAG = "application/x-tavern-peer";

export const dragPeer = (peer: PeerInfo) => (event: DragEvent) => {
  event.dataTransfer.setData(PEER_DRAG, peer.sessionId);
  event.dataTransfer.effectAllowed = "move";
};

function RoomTitle({ room, onRename }: { room: Room; onRename(roomId: string, title: string): Promise<void> }) {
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
        onRename(room.id, title).then(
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

export interface RoomHeaderProps {
  room: Room;
  invitable: InvitablePeer[];
  onMention(handle: string): void;
  onRename(roomId: string, title: string): Promise<void>;
  onMute(roomId: string, handle: string, muted: boolean): Promise<void>;
  onRemovePeer(roomId: string, handle: string): Promise<void>;
  onInvite(roomId: string, sessionId: string): Promise<void>;
  onSetDefaultResponder(roomId: string, handle: string | null): Promise<void>;
  onResume(roomId: string): Promise<void>;
  onSetAutoTurns(roomId: string, max: number): Promise<void>;
  onCloseRoom(roomId: string): Promise<unknown>;
}

export function RoomHeader({
  room,
  invitable,
  onMention,
  onRename,
  onMute,
  onRemovePeer,
  onInvite,
  onSetDefaultResponder,
  onResume,
  onSetAutoTurns,
  onCloseRoom,
}: RoomHeaderProps) {
  const [max, setMax] = useState(String(room.maxAutoTurns));
  const mixed = mixedProjects(room.peers);
  return (
    <header className="room-header">
      <div>
        <RoomTitle room={room} onRename={onRename} />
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
            <button type="button" title={peer.muted ? "Unmute" : "Mute"} onClick={() => void onMute(room.id, peer.handle, !peer.muted)}>
              {peer.muted ? "unmute" : "mute"}
            </button>
            {peer.invited && (
              <button type="button" title="Send back to its directory's room" onClick={() => void onRemovePeer(room.id, peer.handle)}>
                remove
              </button>
            )}
          </span>
        ))}
        {room.peers.length === 0 && (
          <span className="empty">{room.custom ? "No agents here yet." : "No agents are running in this directory."}</span>
        )}
        {invitable.length > 0 && (
          <select aria-label="Invite an agent" value="" onChange={(event) => void onInvite(room.id, event.target.value)}>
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
          <select value={room.defaultResponder ?? ""} onChange={(event) => void onSetDefaultResponder(room.id, event.target.value || null)}>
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
        <button type="button" onClick={() => void onResume(room.id)}>
          {room.paused ? "Resume" : "Reset turns"}
        </button>
        <input aria-label="Auto turns" className="turns-input" value={max} onChange={(event) => setMax(event.target.value)} />
        <button type="button" onClick={() => void onSetAutoTurns(room.id, Number(max))}>
          Set
        </button>
        {room.custom && (
          <button
            type="button"
            onClick={() =>
              window.confirm(`Close "${room.title}"? Its agents go back to their directory rooms.`) && void onCloseRoom(room.id)
            }
          >
            Close room
          </button>
        )}
      </div>
    </header>
  );
}
