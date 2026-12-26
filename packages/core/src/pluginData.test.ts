import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_PLUGIN_DATA_BYTES } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { CoreError, ERR_CONFLICT, ERR_INVALID } from "./errors.js";
import { PluginDataStore } from "./pluginData.js";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-data-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe("PluginDataStore", () => {
  it("persists entries atomically and enforces revision compare-and-set", () => {
    const dir = tempDir();
    const store = new PluginDataStore(dir);

    expect(store.get("kanban", "proj-1")).toBeNull();

    const first = store.set("kanban", "proj-1", { columns: ["todo"], cards: [] }, 0, 1000);
    expect(first.revision).toBe(1);
    expect(first.updatedAt).toBe(1000);

    try {
      store.set("kanban", "proj-1", { stale: true }, 0, 1001);
      throw new Error("expected revision conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(CoreError);
      expect((error as CoreError).code).toBe(ERR_CONFLICT);
    }

    const second = store.set("kanban", "proj-1", { columns: ["todo", "done"], cards: [{ id: 1 }] }, 1, 2000);
    expect(second.revision).toBe(2);

    const reloaded = new PluginDataStore(dir);
    expect(reloaded.get("kanban", "proj-1")).toEqual(second);
  });

  it("rejects unsafe ids and oversized payloads", () => {
    const store = new PluginDataStore(tempDir());
    expect(() => store.get("../escape", "proj-1")).toThrow(CoreError);
    expect(() => store.set("kanban", "bad/id", { ok: true }, 0)).toThrow(CoreError);

    const tooLarge = "x".repeat(MAX_PLUGIN_DATA_BYTES);
    try {
      store.set("kanban", "proj-1", tooLarge, 0);
      throw new Error("expected size limit error");
    } catch (error) {
      expect(error).toBeInstanceOf(CoreError);
      expect((error as CoreError).code).toBe(ERR_INVALID);
    }
  });
});
