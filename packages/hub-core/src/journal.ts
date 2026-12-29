import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { CardChange, CardUpdate, ChatMessage, Delivery, DeliveryStatus, MessageState, Reaction, Sender, SenderTrust } from "@bot-tavern/protocol";
import { hasConsensusMarker } from "./format.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inbound (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  room_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  sender_handle TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_session_id TEXT,
  sender_trust TEXT NOT NULL,
  peer_pid INTEGER,
  target TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  content TEXT NOT NULL,
  state TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS inbound_state ON inbound (state);
CREATE INDEX IF NOT EXISTS inbound_room ON inbound (room_id, seq);
CREATE TABLE IF NOT EXISTS deliveries (
  inbound_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (inbound_id, handle)
);
CREATE TABLE IF NOT EXISTS reactions (
  inbound_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  emoji TEXT NOT NULL,
  active INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (inbound_id, handle, emoji)
);
CREATE TABLE IF NOT EXISTS card_updates (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  change TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const CARD_PAGE = 200;

export interface NewEntry {
  roomId: string;
  sender: Sender;
  peerPid: number | null;
  target: string;
  rawText: string;
  content: string;
  receivedAt: number;
}

interface InboundRow {
  seq: number;
  id: string;
  room_id: string;
  received_at: number;
  sender_handle: string;
  sender_name: string;
  sender_session_id: string | null;
  sender_trust: string;
  target: string;
  raw_text: string;
  content: string;
  state: string;
  note: string | null;
}

interface DeliveryRow {
  handle: string;
  status: string;
  attempts: number;
  error: string | null;
}

/** Append-only record of everything the hub receives. There is no delete: rows only change state. */
export class Journal {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(SCHEMA);
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('id', ?)").run(randomUUID());
  }

  /** Stays with this history, so a reader can tell that sequence numbers started over. */
  id(): string {
    return (this.db.prepare("SELECT value FROM meta WHERE key = 'id'").get() as { value: string }).value;
  }

  addCardUpdate(roomId: string, handle: string, change: CardChange, now = Date.now()): void {
    this.db
      .prepare("INSERT INTO card_updates (room_id, handle, change, received_at) VALUES (?, ?, ?, ?)")
      .run(roomId, handle, JSON.stringify(change), now);
  }

  /** Refiles a room's messages and card changes under another id; nothing is removed. */
  moveRoom(from: string, to: string): void {
    this.db.prepare("UPDATE inbound SET room_id = ? WHERE room_id = ?").run(to, from);
    this.db.prepare("UPDATE card_updates SET room_id = ? WHERE room_id = ?").run(to, from);
  }

  /** The next page of changes after `after`, oldest first. */
  cardUpdates(after: number): CardUpdate[] {
    const rows = this.db
      .prepare("SELECT seq, room_id, handle, change FROM card_updates WHERE seq > ? ORDER BY seq LIMIT ?")
      .all(after, CARD_PAGE) as unknown as { seq: number; room_id: string; handle: string; change: string }[];
    return rows.map((row) => ({ ...(JSON.parse(row.change) as CardChange), seq: row.seq, roomId: row.room_id, by: row.handle }));
  }

  append(entry: NewEntry): string {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO inbound (id, room_id, received_at, sender_handle, sender_name, sender_session_id, sender_trust,
           peer_pid, target, raw_text, content, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received')`,
      )
      .run(
        id,
        entry.roomId,
        entry.receivedAt,
        entry.sender.handle,
        entry.sender.name,
        entry.sender.sessionId,
        entry.sender.trust,
        entry.peerPid,
        entry.target,
        entry.rawText,
        entry.content,
      );
    return id;
  }

  setState(id: string, state: MessageState, note: string | null = null): void {
    this.db.prepare("UPDATE inbound SET state = ?, note = ? WHERE id = ?").run(state, note, id);
  }

  setTarget(id: string, target: string): void {
    this.db.prepare("UPDATE inbound SET target = ? WHERE id = ?").run(target, id);
  }

  assign(id: string, roomId: string, sender: Sender): void {
    this.db
      .prepare(
        `UPDATE inbound SET room_id = ?, sender_handle = ?, sender_name = ?, sender_session_id = ?, sender_trust = ?
         WHERE id = ?`,
      )
      .run(roomId, sender.handle, sender.name, sender.sessionId, sender.trust, id);
  }

  setDelivery(id: string, handle: string, status: DeliveryStatus, error: string | null = null, now = Date.now()): void {
    const counted = status === "pending" || status === "queued" ? 0 : 1;
    this.db
      .prepare(
        `INSERT INTO deliveries (inbound_id, handle, status, attempts, error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (inbound_id, handle) DO UPDATE SET
           status = excluded.status,
           attempts = deliveries.attempts + ?,
           error = excluded.error,
           updated_at = excluded.updated_at`,
      )
      .run(id, handle, status, counted, error, now, counted);
  }

  deliveries(id: string): Delivery[] {
    const rows = this.db
      .prepare("SELECT handle, status, attempts, error FROM deliveries WHERE inbound_id = ? ORDER BY handle")
      .all(id) as unknown as DeliveryRow[];
    return rows.map((row) => ({
      handle: row.handle,
      status: row.status as DeliveryStatus,
      attempts: row.attempts,
      error: row.error,
    }));
  }

  /** A peer's receipt for the messages it names, or for what recently reached it; returns those that changed. */
  confirm(roomId: string, handle: string, refs?: readonly number[], now = Date.now()): string[] {
    const scope = refs ? `AND seq IN (${refs.map(() => "?").join(", ")})` : "ORDER BY seq DESC LIMIT 100";
    const rows = this.db
      .prepare(
        `UPDATE deliveries SET status = 'confirmed', updated_at = ?
         WHERE handle = ? AND status = 'delivered'
           AND inbound_id IN (SELECT id FROM inbound WHERE room_id = ? ${scope})
         RETURNING inbound_id`,
      )
      .all(now, handle, roomId, ...(refs ?? [])) as unknown as { inbound_id: string }[];
    return rows.map((row) => row.inbound_id);
  }

  byRef(roomId: string, ref: number): ChatMessage | null {
    const row = this.db.prepare("SELECT * FROM inbound WHERE room_id = ? AND seq = ?").get(roomId, ref) as unknown as InboundRow | undefined;
    return row ? this.toMessage(row) : null;
  }

  /** Taking a reaction back keeps its row, switched off. */
  setReaction(id: string, handle: string, emoji: string, active: boolean, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO reactions (inbound_id, handle, emoji, active, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (inbound_id, handle, emoji) DO UPDATE SET active = excluded.active, updated_at = excluded.updated_at`,
      )
      .run(id, handle, emoji, active ? 1 : 0, now);
  }

  reactions(id: string): Reaction[] {
    const rows = this.db
      .prepare("SELECT handle, emoji FROM reactions WHERE inbound_id = ? AND active = 1 ORDER BY updated_at, rowid")
      .all(id) as unknown as { handle: string; emoji: string }[];
    const byEmoji = new Map<string, string[]>();
    for (const row of rows) {
      byEmoji.set(row.emoji, [...(byEmoji.get(row.emoji) ?? []), row.handle]);
    }
    return [...byEmoji].map(([emoji, by]) => ({ emoji, by }));
  }

  note(id: string): string | null {
    const row = this.db.prepare("SELECT note FROM inbound WHERE id = ?").get(id) as { note: string | null } | undefined;
    return row?.note ?? null;
  }

  get(id: string): ChatMessage | null {
    const row = this.db.prepare("SELECT * FROM inbound WHERE id = ?").get(id) as unknown as InboundRow | undefined;
    return row ? this.toMessage(row) : null;
  }

  byState(state: MessageState): ChatMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM inbound WHERE state = ? ORDER BY seq")
      .all(state) as unknown as InboundRow[];
    return rows.map((row) => this.toMessage(row));
  }

  /** The newest `limit` messages of a room, oldest first; `before` keeps only those received before that time. */
  room(roomId: string, limit = 200, before = Number.MAX_SAFE_INTEGER): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (SELECT * FROM inbound WHERE room_id = ? AND received_at < ? AND state NOT IN ('reaction', 'receipt', 'card') ORDER BY seq DESC LIMIT ?)
         ORDER BY seq`,
      )
      .all(roomId, before, limit) as unknown as InboundRow[];
    return rows.map((row) => this.toMessage(row));
  }

  count(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM inbound").get() as { n: number };
    return row.n;
  }

  close(): void {
    this.db.close();
  }

  private toMessage(row: InboundRow): ChatMessage {
    const reactions = this.reactions(row.id);
    return {
      id: row.id,
      ref: row.seq,
      roomId: row.room_id,
      sender: {
        handle: row.sender_handle,
        name: row.sender_name,
        sessionId: row.sender_session_id,
        trust: row.sender_trust as SenderTrust,
      },
      target: row.target,
      content: row.content,
      rawText: row.raw_text,
      state: row.state as MessageState,
      consensus: hasConsensusMarker(row.content),
      deliveries: this.deliveries(row.id),
      ...(reactions.length > 0 && { reactions }),
      createdAt: row.received_at,
    };
  }
}
