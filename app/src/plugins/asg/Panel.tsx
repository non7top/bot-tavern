import { useEffect, useRef, useState } from "react";
import type { PluginPanelProps } from "../index.js";
import {
  type AsgReply,
  type AsgRequest,
  filterHitsByProject,
  filterSessionsByProject,
  type SearchHit,
  type SessionContext,
  type SessionSummary,
} from "./shared.js";

const scrollToHit = (element: HTMLElement | null) => element?.scrollIntoView({ block: "center" });

export function AsgPanel({ context }: PluginPanelProps) {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [recent, setRecent] = useState<SessionSummary[]>([]);
  const [recentCursor, setRecentCursor] = useState<string | null>(null);
  const [session, setSession] = useState<{ context: SessionContext; hit: string | null } | null>(null);
  const [allProjects, setAllProjects] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const latest = useRef(0);
  const sessionDirs = useRef(new Map<string, string | null>());

  const projectId = context?.project?.id ?? null;
  const projectPath = context?.project?.path ?? null;
  const machine = context?.project?.machine;
  const unavailableOverNetwork = Boolean(context?.capabilities.projects && !context.capabilities.hostRunner);

  const invokeHost = (op: string, payload: unknown): Promise<AsgReply> => {
    if (context) {
      return context.invokeHost<AsgReply>(op, payload);
    }
    return window.tavern.pluginInvoke("asg", op, payload) as Promise<AsgReply>;
  };

  const ask = (request: AsgRequest, done: (reply: Extract<AsgReply, { ok: true }>) => void) => {
    const token = ++latest.current;
    setBusy(true);
    setNote(null);
    const payload = machine ? { ...request, machine } : request;
    invokeHost(request.op, payload)
      .then((reply) => {
        if (token !== latest.current) {
          return;
        }
        if (reply.ok) {
          if (reply.warnings.length > 0) {
            setNote({ bad: false, text: reply.warnings.join("\n") });
          }
          done(reply);
        } else {
          setNote({ bad: true, text: reply.message });
        }
      })
      .catch((error: Error) => token === latest.current && setNote({ bad: true, text: error.message }))
      .finally(() => token === latest.current && setBusy(false));
  };

  const search = (text: string, from: string | null) =>
    ask({ op: "search", query: text, ...(from ? { cursor: from } : {}) }, (reply) => {
      const found = (reply.data as { hits: SearchHit[] }).hits;
      setSearched(text);
      setSession(null);
      setHits((earlier) => (from ? [...(earlier ?? []), ...found] : found));
      setCursor(reply.nextCursor);
    });

  const list = (from: string | null) =>
    ask({ op: "sessions", ...(from ? { cursor: from } : {}) }, (reply) => {
      const found = (reply.data as { sessions: SessionSummary[] }).sessions;
      for (const item of found) {
        sessionDirs.current.set(item.id, item.working_directory);
      }
      setSession(null);
      setHits(null);
      setRecent((earlier) => (from ? [...earlier, ...found] : found));
      setRecentCursor(reply.nextCursor);
    });

  // Reset to default per-project filtering when switching projects, and fetch sessions once ready.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads when project or host availability changes
  useEffect(() => {
    setAllProjects(false);
    setSession(null);
    setHits(null);
    if (unavailableOverNetwork) {
      setNote({
        bad: true,
        text: "Session search is not available over a network port yet; connect through local, WSL, or ssh.",
      });
      return;
    }
    list(null);
  }, [projectId, unavailableOverNetwork]);

  const open = (id: string, hit: string | null) =>
    ask({ op: "context", sessionId: id }, (reply) => setSession({ context: reply.data as SessionContext, hit }));

  const visibleRecent = filterSessionsByProject(recent, projectPath, allProjects);
  const visibleHits = hits ? filterHitsByProject(hits, projectPath, allProjects, sessionDirs.current) : null;
  const filteredOutCount = hits && visibleHits ? hits.length - visibleHits.length : 0;

  return (
    <section className="asg">
      <header className="room-header">
        <h1>Session search</h1>
        <form
          className="asg-search"
          onSubmit={(event) => {
            event.preventDefault();
            search(query, null);
          }}
        >
          <input aria-label="Search past sessions" placeholder="Search past sessions" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="submit" disabled={busy || unavailableOverNetwork || query.trim() === ""}>
            Search
          </button>
          <button type="button" disabled={busy || unavailableOverNetwork} onClick={() => list(null)}>
            Recent sessions
          </button>
          <button
            type="button"
            disabled={busy || unavailableOverNetwork}
            title="Reads every agent's session history on that machine into the search index"
            onClick={() => ask({ op: "sync" }, () => list(null))}
          >
            Index sessions
          </button>
          {projectPath && (
            <label className="asg-filter" title={projectPath}>
              <input type="checkbox" checked={allProjects} onChange={(event) => setAllProjects(event.target.checked)} />
              All projects
            </label>
          )}
        </form>
      </header>
      <div className="asg-body">
        {busy && <p className="hint">Working...</p>}
        {note && <p className={note.bad ? "problem asg-text" : "hint asg-text"}>{note.text}</p>}
        {session ? (
          <>
            <button type="button" onClick={() => setSession(null)}>
              Back to results
            </button>
            {session.context.truncation?.truncated && <p className="hint">Only part of this session is shown.</p>}
            {session.context.messages
              .filter((message) => message.payload.text)
              .map((message) => (
                <article
                  key={message.id}
                  ref={message.id === session.hit ? scrollToHit : undefined}
                  className={message.id === session.hit ? "asg-item asg-hit" : "asg-item"}
                >
                  <small>
                    {message.payload.role ?? "unknown"}
                    {message.payload.is_sidechain ? " (subagent)" : ""}
                    {message.payload.timestamp ? ` - ${new Date(message.payload.timestamp).toLocaleString()}` : ""}
                  </small>
                  <div className="asg-text">{message.payload.text}</div>
                </article>
              ))}
          </>
        ) : (
          <>
            {visibleHits === null &&
              visibleRecent.map((item) => (
                <button type="button" key={item.id} className="asg-item" onClick={() => open(item.id, null)}>
                  <span className="asg-text">{item.title ?? item.id}</span>
                  <small>
                    {[
                      item.provider,
                      item.repo ?? item.working_directory,
                      item.last_timestamp && new Date(item.last_timestamp).toLocaleString(),
                      item.message_count !== null && `${item.message_count} messages`,
                    ]
                      .filter(Boolean)
                      .join(" - ")}
                  </small>
                </button>
              ))}
            {visibleHits === null && recent.length > 0 && visibleRecent.length === 0 && !allProjects && projectPath && (
              <p className="hint">No recent sessions in {context?.project?.title ?? projectPath}. Enable All projects to view other workspaces.</p>
            )}
            {visibleHits === null && recentCursor && (
              <button type="button" disabled={busy} onClick={() => list(recentCursor)}>
                More sessions
              </button>
            )}
            {visibleHits?.length === 0 && (
              <p className="hint">
                {filteredOutCount > 0
                  ? `No matches in ${context?.project?.title ?? projectPath} (${filteredOutCount} in other projects).`
                  : `Nothing found for "${searched}".`}
              </p>
            )}
            {visibleHits?.map((hit) => (
              <button type="button" key={hit.id} className="asg-item" disabled={!hit.session_id} onClick={() => hit.session_id && open(hit.session_id, hit.id)}>
                <span className="asg-text">{hit.text}</span>
                {(hit.occurrences ?? 1) > 1 && <small>{hit.occurrences} matches in this session</small>}
              </button>
            ))}
            {cursor && (
              <button type="button" disabled={busy} onClick={() => search(searched, cursor)}>
                More results
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
