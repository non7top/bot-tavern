import type { ChatMessage, PeerInfo } from "@bot-tavern/protocol";
import { useEffect, useRef, useState } from "react";

interface FeedProps {
  messages: ChatMessage[];
  peers: PeerInfo[];
  roomId: string | null;
  onResolve(messageId: string, action: "release" | "archive", roomId?: string, handle?: string): void;
}

const hue = (text: string) => [...text].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 360, 7);

function Resolve({ message, peers, roomId, onResolve }: { message: ChatMessage } & Omit<FeedProps, "messages">) {
  const [handle, setHandle] = useState(message.sender.trust === "claimed" ? message.sender.handle : (peers[0]?.handle ?? ""));
  return (
    <div className="resolve">
      <span>Sender not verified. Release as</span>
      <select value={handle} onChange={(event) => setHandle(event.target.value)}>
        {peers.map((peer) => (
          <option key={peer.handle} value={peer.handle}>
            @{peer.handle}
          </option>
        ))}
      </select>
      <button type="button" disabled={!handle || !(message.roomId || roomId)} onClick={() => onResolve(message.id, "release", message.roomId || (roomId ?? undefined), handle)}>
        Release
      </button>
      <button type="button" onClick={() => onResolve(message.id, "archive")}>
        Archive
      </button>
    </div>
  );
}

function MessageView(props: { message: ChatMessage } & Omit<FeedProps, "messages">) {
  const { message } = props;
  const fromUser = message.sender.handle === "user" && message.sender.trust === "verified";
  const failed = message.deliveries.filter((d) => d.status === "failed");
  return (
    <article className={`message${fromUser ? " from-user" : ""}${message.target === "user" ? " to-user" : ""}${message.consensus ? " consensus" : ""}`}>
      <header>
        <span className="badge" style={{ background: `hsl(${hue(message.sender.sessionId ?? message.sender.handle)} 45% 38%)` }}>
          {message.sender.handle}
        </span>
        {message.sender.trust !== "verified" && <span className="trust">{message.sender.trust}</span>}
        <span className="target">&rarr; @{message.target}</span>
        {message.state !== "routed" && <span className={`state ${message.state}`}>{message.state}</span>}
        {message.consensus && <span className="state consensus">consensus</span>}
        <time>{new Date(message.createdAt).toLocaleTimeString()}</time>
      </header>
      <p>{message.content}</p>
      {failed.length > 0 && <div className="failures">Not delivered to {failed.map((d) => `@${d.handle} (${d.error ?? "error"})`).join(", ")}</div>}
      {message.state === "quarantined" && <Resolve {...props} />}
    </article>
  );
}

export function Feed(props: FeedProps) {
  const end = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the list grows
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [props.messages.length]);
  return (
    <div className="feed">
      {props.messages.map((message) => (
        <MessageView key={message.id} {...props} message={message} />
      ))}
      <div ref={end} />
    </div>
  );
}
