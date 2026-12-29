import { BOARD_COLUMNS, type CardUpdate } from "@bot-tavern/protocol";

type Stored = Record<string, unknown>;

/**
 * Applies changes the board has not seen yet; null when there is nothing to store, or the data is not a board.
 * The app owns the card shape, so everything it does not name here is carried over as it is.
 */
export function applyCardUpdates(data: unknown, journal: string, updates: readonly CardUpdate[]): Stored | null {
  const board = (data ?? { cards: [] }) as { cards?: unknown; applied?: Record<string, number> };
  if (!Array.isArray(board.cards)) {
    return null;
  }
  const seen = board.applied?.[journal] ?? 0;
  const fresh = updates.filter((u) => u.seq > seen);
  if (fresh.length === 0) {
    return null;
  }
  const cards = [...(board.cards as (Stored | null)[])];
  for (const { seq, roomId: _, by, card, title, notes, column } of fresh) {
    const id = card ?? `${journal.slice(0, 8)}-${seq}`;
    const change = { ...(title && { title }), ...(notes !== undefined && { notes }), ...(column && { column }), by };
    const at = cards.findIndex((c) => c?.id === id);
    if (at >= 0) {
      cards[at] = { ...cards[at], ...change };
    } else {
      // An id the board does not have still gets a card, so the report is not lost.
      cards.push({ id, title: `Unknown card ${id}`, notes: "", column: BOARD_COLUMNS[0], ...change });
    }
  }
  return { ...board, cards, applied: { ...board.applied, [journal]: fresh.at(-1)?.seq } };
}
