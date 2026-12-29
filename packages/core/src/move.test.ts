import { describe, expect, it, vi } from "vitest";
import { Core } from "./core.js";
import { ERR_INVALID } from "./errors.js";

describe("moving a project", () => {
  it("keeps its id and data, and replaces the empty entry a scan made at the new path", async () => {
    const core = new Core();
    const { id } = core.addProject({ path: "/srv/old" });
    core.setPluginData("kanban", id, { cards: [] }, 0);
    const found = core.projects.registerDiscovered("/srv/new");

    const moved = await core.moveProject(id, "/srv/new/");
    expect(moved).toMatchObject({ id, path: "/srv/new", title: "new" });
    expect(core.listProjects().map((p) => p.id)).toEqual([id]);
    expect(core.projects.get(found.project.id)).toBeNull();
    expect(core.getPluginData("kanban", id)?.revision).toBe(1);
  });

  it("refuses a path in use by a project with data, or when the history cannot move", async () => {
    const core = new Core();
    const { id } = core.addProject({ path: "/srv/old", title: "Mine" });
    const other = core.addProject({ path: "/srv/taken" });
    core.setPluginData("kanban", other.id, { cards: [] }, 0);
    await expect(core.moveProject(id, "/srv/taken")).rejects.toMatchObject({ code: ERR_INVALID });
    await expect(core.moveProject(id, "here")).rejects.toMatchObject({ code: ERR_INVALID });

    const call = vi.fn().mockRejectedValueOnce(new Error("stop the agents")).mockResolvedValue({ roomId: "/real/new" });
    core.setChatBridge({ listRooms: () => [], call: call as never });
    await expect(core.moveProject(id, "/srv/new")).rejects.toThrow("stop the agents");
    expect(core.projects.get(id)?.path).toBe("/srv/old");

    expect(await core.moveProject(id, "/srv/new")).toMatchObject({ path: "/real/new", title: "Mine" });
    expect(call).toHaveBeenLastCalledWith("move_room", { from: "/srv/old", to: "/srv/new", machine: "local" });
  });
});
