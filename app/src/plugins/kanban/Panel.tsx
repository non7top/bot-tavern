import { LAUNCHER_PRESETS, type LauncherPreset, type LauncherReply } from "@bot-tavern/protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { PluginPanelProps } from "../index.js";
import { addCard, type Board, type Card, cardMessage, COLUMN_TITLES, COLUMNS, type Column, EMPTY_BOARD, listCards, parseBoard, patchCard, removeCard } from "./board.js";

interface Draft {
  card: Card;
  title: string;
  notes: string;
}

export function KanbanPanel({ context }: PluginPanelProps) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [roomId, setRoomId] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const latest = useRef(context);
  latest.current = context;

  const project = context?.project ?? null;
  const enabled = context?.capabilities.pluginData ?? false;
  const rooms = context?.rooms ?? [];
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0] ?? null;
  const entry = context?.pluginData.get() ?? null;
  const board = entry ? parseBoard(entry.data) : EMPTY_BOARD;
  const mayStart = context?.capabilities.launcher ?? false;
  const ready = enabled && project !== null && loaded === project.id && board !== null;

  const load = async () => {
    const id = latest.current?.project?.id;
    try {
      await latest.current?.pluginData.load();
      if (latest.current?.project?.id === id) {
        setLoaded(id ?? null);
      }
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads on a project change only
  useEffect(() => {
    setLoaded(null);
    setProblem(null);
    setDraft(null);
    setNewTitle("");
    setSent(null);
    setStarted(null);
    if (enabled && project) {
      void load();
    }
  }, [project?.id, enabled]);

  /** Applies one change to the newest board; false when it was not stored. */
  const change = async (apply: (board: Board) => Board) => {
    const current = latest.current;
    const stored = current?.pluginData.get() ?? null;
    const base = stored ? parseBoard(stored.data) : EMPTY_BOARD;
    if (!current || !base) {
      return false;
    }
    setBusy(true);
    setProblem(null);
    try {
      await current.pluginData.save(apply(base), stored?.revision ?? 0);
      return true;
    } catch (error) {
      setProblem(`Not saved: ${(error as Error).message}`);
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const title = newTitle.trim();
    if (title && (await change((b) => addCard(b, { id: crypto.randomUUID().slice(0, 8), title, notes: "", column: "todo" })))) {
      setNewTitle("");
    }
  };

  const saveDraft = async () => {
    if (!draft) {
      return;
    }
    const now = board && listCards(board).find((c) => c.id === draft.card.id);
    if (!now || now.title !== draft.card.title || now.notes !== draft.card.notes) {
      setProblem("This card was changed elsewhere. Copy your text, then cancel.");
      return;
    }
    const title = draft.title.trim() || now.title;
    if (await change((b) => patchCard(b, now.id, { title, notes: draft.notes }))) {
      setDraft(null);
    }
  };

  const send = async (card: Card) => {
    if (!room) {
      return;
    }
    setProblem(null);
    setSent(null);
    try {
      const machine = room.machine ? { machine: room.machine } : {};
      await latest.current?.call("send_message", { roomId: room.id, text: cardMessage(card), ...machine });
      setSent(card.id);
    } catch (error) {
      setProblem(`Not sent: ${(error as Error).message}`);
    }
  };

  const startAgent = async (card: Card, preset: LauncherPreset) => {
    const current = latest.current;
    if (!current?.project) {
      return;
    }
    const { id, machine } = current.project;
    setStarting(true);
    setProblem(null);
    setStarted(null);
    try {
      const reply = await current.invokeHost<LauncherReply<"spawn_agent">>("spawn_agent", {
        projectId: id,
        preset,
        worktree: true,
        text: cardMessage(card),
        ...(room?.custom ? { roomId: room.id } : {}),
        machine,
      });
      if (latest.current?.project?.id !== id) {
        return;
      }
      if (!reply.ok) {
        setProblem(`Not started: ${reply.message}`);
        return;
      }
      setStarted(reply.data.name);
      await change((b) => patchCard(b, card.id, { column: "in_progress" }));
    } catch (error) {
      setProblem(`Not started: ${(error as Error).message}`);
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="asg">
      <header className="room-header">
        <h1>Board</h1>
        {ready && (
          <form onSubmit={(e) => void add(e)}>
            <input aria-label="New card title" placeholder="New card" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
            <button type="submit" disabled={busy || !newTitle.trim()}>
              Add
            </button>
          </form>
        )}
        {ready && rooms.length > 1 && (
          <label>
            Send to{" "}
            <select value={room?.id} onChange={(e) => setRoomId(e.target.value)}>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      <div className="asg-body">
        {!enabled && <p className="hint">This connection cannot store a board.</p>}
        {enabled && !project && <p className="hint">Select a project.</p>}
        {enabled && project && board === null && <p className="problem">The stored board cannot be read, so it is left as it is.</p>}
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {started && (
          <p className="hint">
            The card goes to the agent when it joins. If it does not join, answer its startup questions with: tmux attach -t {started}
          </p>
        )}
        {ready && (
          <div className="kanban">
            {COLUMNS.map((column) => (
              <section key={column} aria-label={COLUMN_TITLES[column]}>
                <h2>{COLUMN_TITLES[column]}</h2>
                {listCards(board)
                  .filter((card) => card.column === column)
                  .map((card) => (
                    <div key={card.id} className="asg-item">
                      {draft?.card.id === card.id ? (
                        <>
                          <input aria-label="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                          <textarea aria-label="Notes" rows={4} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
                          <div className="buttons">
                            <button type="button" disabled={busy} onClick={() => void saveDraft()}>
                              Save
                            </button>
                            <button type="button" onClick={() => setDraft(null)}>
                              Cancel
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <strong>{card.title}</strong>
                          {card.notes && <small className="notes">{card.notes}</small>}
                          {card.by && <small>last changed by @{card.by}</small>}
                          <div className="buttons">
                            <select
                              aria-label="Column"
                              disabled={busy}
                              value={card.column}
                              onChange={(e) => void change((b) => patchCard(b, card.id, { column: e.target.value as Column }))}
                            >
                              {COLUMNS.map((c) => (
                                <option key={c} value={c}>
                                  {COLUMN_TITLES[c]}
                                </option>
                              ))}
                            </select>
                            <button type="button" onClick={() => setDraft({ card, title: card.title, notes: card.notes })}>
                              Edit
                            </button>
                            {room && (
                              <button type="button" onClick={() => void send(card)}>
                                {sent === card.id ? "Sent" : "Send to chat"}
                              </button>
                            )}
                            {mayStart && (
                              <select
                                aria-label="Start agent"
                                disabled={busy || starting}
                                value=""
                                onChange={(e) => void startAgent(card, e.target.value as LauncherPreset)}
                              >
                                <option value="" disabled>
                                  Start agent...
                                </option>
                                {LAUNCHER_PRESETS.map((preset) => (
                                  <option key={preset} value={preset}>
                                    {preset}
                                  </option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => window.confirm(`Delete "${card.title}"?`) && void change((b) => removeCard(b, card.id))}
                            >
                              Delete
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
