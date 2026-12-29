export const BOARD_PLUGIN_ID = "kanban";

export const BOARD_COLUMNS = ["todo", "in_progress", "review", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

/** What a `card` frame may change. Without `card` it adds one, and then needs a `title`. */
export interface CardChange {
  card?: string;
  title?: string;
  notes?: string;
  column?: BoardColumn;
}

/** A change a verified agent asked for, in the order the hub received them. */
export interface CardUpdate extends CardChange {
  seq: number;
  roomId: string;
  by: string;
}

export function isCardChange(value: Record<string, unknown>): boolean {
  const text = (v: unknown) => v === undefined || (typeof v === "string" && v.trim() !== "");
  return (
    text(value.card) &&
    text(value.title) &&
    (value.notes === undefined || typeof value.notes === "string") &&
    (value.column === undefined || BOARD_COLUMNS.includes(value.column as BoardColumn)) &&
    (value.card !== undefined || value.title !== undefined)
  );
}
