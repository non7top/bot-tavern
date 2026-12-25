/** What the window may ask of agent-session-grep. The main process builds the command line from it; no raw arguments cross. */
export type AsgRequest =
  | { op: "search"; query: string; cursor?: string }
  | { op: "context"; sessionId: string }
  | { op: "sync" };

export type AsgReply =
  | { ok: true; data: unknown; nextCursor: string | null; warnings: string[] }
  | { ok: false; code: string; message: string };

export interface SearchHit {
  id: string;
  session_id: string | null;
  text: string | null;
  occurrences?: number;
}

export interface ContextMessage {
  id: string;
  payload: { role?: string; text?: string; timestamp?: string };
}

export interface SessionContext {
  messages: ContextMessage[];
  truncation?: { truncated: boolean; reason: string | null };
}
