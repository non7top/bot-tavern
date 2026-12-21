import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { ChatMessage, Delivery, DeliveryStatus, MessageState, Sender, SenderTrust } from "@bot-tavern/protocol";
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
`;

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
        `SELECT * FROM (SELECT * FROM inbound WHERE room_id = ? AND received_at < ? ORDER BY seq DESC LIMIT ?)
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
    return {
      id: row.id,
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
      createdAt: row.received_at,
    };
  }
}
