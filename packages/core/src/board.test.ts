import type { CardUpdate } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { applyCardUpdates } from "./board.js";
import { Core } from "./core.js";

const update = (seq: number, change: Partial<CardUpdate>): CardUpdate => ({ seq, roomId: "/srv/app", by: "alpha", ...change });

describe("card updates", () => {
  it("applies each change once, keeping the user's later edits and fields it does not know", () => {
    const card = { id: "c1", title: "fix login", column: "todo", owner: "x" };
    const first = applyCardUpdates({ cards: [card, "odd"] }, "j1", [update(1, { card: "c1", column: "review" })]);
    expect(first).toEqual({ cards: [{ ...card, column: "review", by: "alpha" }, "odd"], applied: { j1: 1 } });

    const moved = { ...first, cards: [{ ...card, column: "done" }] };
    expect(applyCardUpdates(moved, "j1", [update(1, { card: "c1", column: "review" })])).toBeNull();
    // A hub with a new history numbers from 1 again.
    expect(applyCardUpdates(moved, "j2", [update(1, { card: "c1", column: "todo" })])?.cards).toMatchObject([{ column: "todo" }]);
  });

  it("adds cards, also for an id it does not have, and leaves data it cannot read alone", () => {
    const board = applyCardUpdates(undefined, "journal-1", [update(1, { title: "new" }), update(2, { card: "gone", column: "done" })]);
    expect(board?.cards).toEqual([
      { id: "journal--1", title: "new", notes: "", column: "todo", by: "alpha" },
      { id: "gone", title: "Unknown card gone", notes: "", column: "done", by: "alpha" },
    ]);
    expect(applyCardUpdates("not a board", "j1", [update(1, { title: "x" })])).toBeNull();
  });

  it("writes to the board of the room's project only", () => {
    const core = new Core();
    const { id } = core.addProject({ path: "/srv/app" });
    const events: string[] = [];
    core.subscribe((event) => events.push(event.name));
    const projectOf = (roomId: string) => (roomId === "/srv/app" ? id : null);
    core.applyCards("j1", [update(1, { title: "a" }), update(2, { title: "b", roomId: "/elsewhere" })], projectOf);
    expect(core.getPluginData("kanban", id)?.data).toMatchObject({ cards: [{ title: "a" }], applied: { j1: 1 } });
    expect(events).toEqual(["plugin_data_updated"]);
  });
});
