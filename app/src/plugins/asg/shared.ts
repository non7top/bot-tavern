/** What the window may ask of agent-session-grep. The main process builds the command line from it; no raw arguments cross. */
export type AsgRequest = (
  | { op: "search"; query: string; cursor?: string }
  | { op: "context"; sessionId: string }
  | { op: "sessions"; cursor?: string }
  | { op: "sync" }
) & { machine?: string };

export type AsgReply =
  | { ok: true; data: unknown; nextCursor: string | null; warnings: string[] }
  | { ok: false; code: string; message: string };

export interface SearchHit {
  id: string;
  session_id: string | null;
  text: string | null;
  occurrences?: number;
  working_directory?: string | null;
}

export interface SessionSummary {
  id: string;
  provider: string | null;
  title: string | null;
  repo: string | null;
  working_directory: string | null;
  last_timestamp: string | null;
  message_count: number | null;
}

export interface ContextMessage {
  id: string;
  payload: { role?: string; text?: string; timestamp?: string; is_sidechain?: boolean };
}

export interface SessionContext {
  messages: ContextMessage[];
  truncation?: { truncated: boolean; reason: string | null };
}

export function normalizeFsPath(raw: string): string {
  const trimmed = raw.trim().replaceAll("\\", "/");
  if (!trimmed) {
    return "";
  }
  if (/^[A-Za-z]:\/*$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}/`;
  }
  if (/^\/+$/.test(trimmed)) {
    return "/";
  }
  return trimmed.replace(/\/+$/, "");
}

export function matchesProjectPath(candidate: string | null | undefined, projectPath: string): boolean {
  if (!candidate) {
    return false;
  }
  const normalizedCandidate = normalizeFsPath(candidate);
  const normalizedProject = normalizeFsPath(projectPath);
  if (!normalizedCandidate || !normalizedProject) {
    return false;
  }
  if (normalizedProject === "/") {
    return true;
  }
  return normalizedCandidate === normalizedProject || normalizedCandidate.startsWith(`${normalizedProject}/`);
}

export function filterSessionsByProject(
  sessions: readonly SessionSummary[],
  projectPath: string | null,
  includeAll: boolean,
): SessionSummary[] {
  if (!projectPath || includeAll) {
    return [...sessions];
  }
  return sessions.filter((s) => matchesProjectPath(s.working_directory, projectPath));
}

export function filterHitsByProject(
  hits: readonly SearchHit[],
  projectPath: string | null,
  includeAll: boolean,
  sessionDirs: ReadonlyMap<string, string | null>,
): SearchHit[] {
  if (!projectPath || includeAll) {
    return [...hits];
  }
  return hits.filter((hit) => {
    const dir = hit.working_directory ?? (hit.session_id ? sessionDirs.get(hit.session_id) : undefined);
    return matchesProjectPath(dir, projectPath);
  });
}
