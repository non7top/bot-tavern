import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CoreError } from "./errors.js";
import { normalizeProjectPath, ProjectStore } from "./projects.js";

const tempDirs: string[] = [];

function tempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-proj-"));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe("normalizeProjectPath", () => {
  it("strips trailing separators while preserving roots", () => {
    expect(normalizeProjectPath("/srv/repo/")).toBe("/srv/repo");
    expect(normalizeProjectPath("/")).toBe("/");
    expect(normalizeProjectPath("C:\\repo\\")).toBe("C:\\repo");
    expect(normalizeProjectPath("C:\\")).toBe("C:\\");
    expect(() => normalizeProjectPath("   ")).toThrow(CoreError);
  });
});

describe("ProjectStore", () => {
  it("persists add, rename, and archive across reloads", () => {
    const file = tempFile("projects.json");
    const store = new ProjectStore(file);

    const added = store.add({ path: "/srv/alpha/", title: "Alpha", machine: "wsl" }, 100);
    expect(added.path).toBe("/srv/alpha");
    expect(added.machine).toBe("wsl");
    expect(added.archived).toBe(false);

    const renamed = store.rename(added.id, "Alpha Renamed");
    expect(renamed.title).toBe("Alpha Renamed");

    const archived = store.archive(added.id);
    expect(archived.archived).toBe(true);
    expect(store.list()).toEqual([]);
    expect(store.list(true)).toHaveLength(1);

    const reloaded = new ProjectStore(file);
    expect(reloaded.list()).toEqual([]);
    expect(reloaded.get(added.id)?.archived).toBe(true);
  });

  it("keeps archived projects archived on discovery until explicitly re-added", () => {
    const file = tempFile("projects.json");
    const store = new ProjectStore(file);

    const first = store.registerDiscovered("/srv/beta", "local", 10);
    expect(first.changed).toBe(true);
    expect(first.project.title).toBe("beta");

    store.archive(first.project.id);
    const rescan = store.registerDiscovered("/srv/beta/", "local", 20);
    expect(rescan.changed).toBe(false);
    expect(rescan.project.archived).toBe(true);
    expect(store.list()).toEqual([]);

    const unarchived = store.add({ path: "/srv/beta", title: "Beta Back", machine: "local" }, 30);
    expect(unarchived.id).toBe(first.project.id);
    expect(unarchived.archived).toBe(false);
    expect(unarchived.title).toBe("Beta Back");
  });
});
