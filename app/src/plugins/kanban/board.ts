import { BOARD_COLUMNS, type BoardColumn } from "@bot-tavern/protocol";

export const COLUMNS = BOARD_COLUMNS;
export type Column = BoardColumn;

export const COLUMN_TITLES: Record<Column, string> = { todo: "To do", in_progress: "In progress", review: "Review", done: "Done" };

export interface Card {
  id: string;
  title: string;
  notes: string;
  column: Column;
  /** The agent that last changed it. */
  by?: string;
}

/** `cards` keeps entries this version cannot show, so saving never loses them. */
export interface Board {
  cards: unknown[];
}

export const EMPTY_BOARD: Board = { cards: [] };

/** Null when the stored data is not a board, which must then not be overwritten. */
export function parseBoard(data: unknown): Board | null {
  const cards = (data as Partial<Board> | null)?.cards;
  return Array.isArray(cards) ? { ...(data as Board), cards } : null;
}

const isCard = (value: unknown): value is Card => {
  const card = value as Partial<Card> | null;
  return typeof card?.id === "string" && typeof card.title === "string";
};

export const listCards = (board: Board): Card[] =>
  board.cards.filter(isCard).map((card) => ({
    ...card,
    notes: typeof card.notes === "string" ? card.notes : "",
    column: COLUMNS.includes(card.column) ? card.column : "todo",
  }));

// The id is what an agent names when it reports back on the card.
export const cardMessage = (card: Card): string => `[card ${card.id}] ${card.title}${card.notes ? `\n\n${card.notes}` : ""}`;

export const addCard = (board: Board, card: Card): Board => ({ ...board, cards: [...board.cards, card] });

export const patchCard = (board: Board, id: string, patch: Partial<Card>): Board => ({
  ...board,
  cards: board.cards.map((card) => (isCard(card) && card.id === id ? { ...card, ...patch } : card)),
});

export const removeCard = (board: Board, id: string): Board => ({
  ...board,
  cards: board.cards.filter((card) => !(isCard(card) && card.id === id)),
});
