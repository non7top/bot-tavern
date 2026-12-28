import { type ChatMessage, mixedProjects, parseMention, type PeerInfo, splitPayload } from "@bot-tavern/protocol";
import { type CSSProperties, Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentLook, peerDetails } from "../../renderer/agents.js";
import { imageType, keptPaths } from "../../renderer/attachments.js";
import { type DeliveryMark, deliveryMark, deliveryRows, outboxMark } from "../../renderer/delivery.js";
import { MessageMarkdown, mentionsUser } from "../../renderer/Markdown.js";
import { Payload } from "../../renderer/Payload.js";
import { nearBottom } from "../../renderer/scroll.js";
import type { QueuedMessage } from "../../renderer/state.js";
import { FileButton } from "./FileButton.js";
import { ImagePreview } from "./ImagePreview.js";
import { Reactions } from "./Reactions.js";

interface FeedProps {
  messages: ChatMessage[];
  /** Messages of this room the hub has not accepted yet, shown after the others. */
  outbox: QueuedMessage[];
  connected: boolean;
  onRetry(id: string): void;
  onDiscard(id: string): void;
  peers: PeerInfo[];
  roomId: string | null;
  /** A click on a sender's name addresses the next message to them. */
  onMention?(handle: string): void;
  /** Loads the page before the oldest message shown and resolves with how many it found. */
  onLoadOlder?(): Promise<number>;
  pageSize?: number;
  onResolve(messageId: string, action: "release" | "archive", roomId?: string, handle?: string): void;
  onReact(messageId: string, emoji: string): void;
}

const USER_TINT = "hsl(212 85% 80%)";

const hue = (text: string) => [...text].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 360, 7);
/** An agent's tint, kept out of the blues that mark the user's own messages. */
const agentHue = (text: string) => (240 + (hue(text) % 310)) % 360;

export function AgentIcon({ peer }: { peer: PeerInfo }) {
  const look = agentLook(peer.agent);
  return (
    <span className="agent-icon" title={peerDetails(peer)} style={{ background: look.color }}>
      {look.glyph}
    </span>
  );
}

function TargetBadge({ target, peers }: { target: string; peers: PeerInfo[] }) {
  const kind = target === "all" ? "all" : target === "user" ? "user" : "agent";
  const peer = peers.find((p) => p.handle === target);
  const style = kind === "agent" ? { background: `hsl(${agentHue(peer?.sessionId ?? target)} 45% 38%)` } : undefined;
  return (
    <span className={`target target-${kind}`} style={style} title={kind === "all" ? "For everyone in the room" : kind === "user" ? "For you" : `For @${target}`}>
      &rarr; @{target}
    </span>
  );
}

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

function OutboxView({ entry, connected, onRetry, onDiscard, peers }: { entry: QueuedMessage } & Pick<FeedProps, "connected" | "onRetry" | "onDiscard" | "peers">) {
  const mark = outboxMark(entry, connected);
  return (
    <article className="message from-user outbox" style={{ "--tint": USER_TINT } as CSSProperties}>
      <header>
        <span className="badge" style={{ background: "hsl(212 55% 38%)" }}>
          user
        </span>
        <TargetBadge target={parseMention(entry.text).target} peers={peers} />
        <span className={`mark ${mark.tone}`}>{mark.text}</span>
        <time>{new Date(entry.createdAt).toLocaleTimeString()}</time>
      </header>
      <MessageMarkdown content={entry.text} />
      {entry.error !== null && (
        <div className="resolve">
          <button type="button" onClick={() => onRetry(entry.id)}>
            Send again
          </button>
          <button type="button" onClick={() => onDiscard(entry.id)}>
            Discard
          </button>
        </div>
      )}
    </article>
  );
}

function DeliveryMarkView({ message, mark, peers }: { message: ChatMessage; mark: DeliveryMark; peers: PeerInfo[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const rows = deliveryRows(message, peers);

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const ticks = mark.label === undefined ? "" : " ticks";
  if (rows.length === 0) {
    return <span className={`mark ${mark.tone}`}>{mark.text}</span>;
  }
  return (
    <span className="mark-box" ref={box}>
      <button
        type="button"
        className={`mark ${mark.tone}${ticks}`}
        aria-expanded={open}
        aria-label={mark.label}
        title={mark.label ?? "Who received it"}
        onClick={() => setOpen(!open)}
      >
        {mark.text}
      </button>
      {open && (
        <div className="delivery-popup" role="dialog" aria-label="Delivery details">
          <div className="delivery-intro">Every agent in the room gets a copy of each message, whoever it is for.</div>
          {rows.map((row) => (
            <div key={row.handle} className="delivery-row">
              <span className="delivery-handle">@{row.handle}</span>
              <span className={`delivery-outcome ${row.tone}`}>{row.outcome}</span>
              {row.reason && <span className="delivery-reason">{row.reason}</span>}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

function MessageView(props: { message: ChatMessage } & Omit<FeedProps, "messages">) {
  const { message, onMention } = props;
  const sender = props.peers.find((p) => p.handle === message.sender.handle);
  const fromUser = message.sender.handle === "user" && message.sender.trust === "verified";
  const failed = message.deliveries.filter((d) => d.status === "failed");
  const mark = deliveryMark(message);
  const { body, frames } = splitPayload(message.content);
  return (
    <article
      className={`message${fromUser ? " from-user" : ""}${!fromUser && (message.target === "user" || mentionsUser(body)) ? " to-user" : ""}${message.consensus ? " consensus" : ""}`}
      style={{ "--tint": fromUser ? USER_TINT : `hsl(${agentHue(message.sender.sessionId ?? message.sender.handle)} 55% 84%)` } as CSSProperties}
    >
      <header>
        {sender && <AgentIcon peer={sender} />}
        <button
          type="button"
          className="badge"
          disabled={!onMention || fromUser}
          title={fromUser ? undefined : `Address @${message.sender.handle}`}
          style={{ background: `hsl(${agentHue(message.sender.sessionId ?? message.sender.handle)} 45% 38%)` }}
          onClick={() => onMention?.(message.sender.handle)}
        >
          {message.sender.handle}
        </button>
        {sender && mixedProjects(props.peers) && <span className="project">{sender.project}</span>}
        {message.sender.trust !== "verified" && <span className="trust">{message.sender.trust}</span>}
        <TargetBadge target={message.target} peers={props.peers} />
        {message.state !== "routed" && message.state !== "received" && <span className={`state ${message.state}`}>{message.state}</span>}
        {mark && <DeliveryMarkView message={message} mark={mark} peers={props.peers} />}
        {message.consensus && <span className="state consensus">consensus</span>}
        <time>{new Date(message.createdAt).toLocaleTimeString()}</time>
      </header>
      <MessageMarkdown content={body} />
      {keptPaths(message.content).map((path) => {
        const type = imageType(path);
        return (
          <Fragment key={path}>
            {type && <ImagePreview path={path} type={type} connected={props.connected} />}
            <FileButton path={path} />
          </Fragment>
        );
      })}
      {frames.length > 0 && <Payload message={message} frames={frames} />}
      {failed.length > 0 && <div className="failures">Not delivered to {failed.map((d) => `@${d.handle} (${d.error ?? "error"})`).join(", ")}</div>}
      {message.state === "quarantined" && <Resolve {...props} />}
      <Reactions reactions={message.reactions ?? []} onReact={(emoji) => props.onReact(message.id, emoji)} />
    </article>
  );
}

export function Feed(props: FeedProps) {
  const list = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [seen, setSeen] = useState(props.messages.length + props.outbox.length);
  const count = props.messages.length + props.outbox.length;

  const toBottom = () => {
    const el = list.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  };

  // Follow new messages only while the view already shows the end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list grows
  useLayoutEffect(() => {
    if (atBottom) {
      toBottom();
      setSeen(count);
    }
  }, [count]);

  const onScroll = () => {
    const el = list.current;
    if (el) {
      const bottom = nearBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
      setAtBottom(bottom);
      if (bottom) {
        setSeen(count);
      }
    }
  };

  const page = props.pageSize ?? 200;
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const loadOlder = async () => {
    const el = list.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    setLoading(true);
    try {
      const loaded = (await props.onLoadOlder?.()) ?? 0;
      setMore(loaded === page);
      setSeen((n) => n + loaded);
    } catch {
      // the store shows the error
    } finally {
      setLoading(false);
      requestAnimationFrame(() => {
        if (el) {
          el.scrollTop = el.scrollHeight - before;
        }
      });
    }
  };

  const unseen = atBottom ? 0 : Math.max(0, count - seen);
  return (
    <div className="feed-wrap">
      <div className="feed" ref={list} onScroll={onScroll} onLoadCapture={() => atBottom && toBottom()}>
        {props.onLoadOlder && more && props.messages.length >= page && (
          <button type="button" className="older" disabled={loading} onClick={() => void loadOlder()}>
            {loading ? "Loading..." : "Load older messages"}
          </button>
        )}
        {props.messages.map((message) => (
          <MessageView key={message.id} {...props} message={message} />
        ))}
        {props.outbox.map((entry) => (
          <OutboxView key={entry.id} entry={entry} connected={props.connected} onRetry={props.onRetry} onDiscard={props.onDiscard} peers={props.peers} />
        ))}
      </div>
      {!atBottom && (
        <button type="button" className="jump" onClick={toBottom}>
          Jump to current{unseen > 0 ? ` (${unseen} new)` : ""}
        </button>
      )}
    </div>
  );
}
