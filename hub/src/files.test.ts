import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_FILE_BYTES } from "@bot-tavern/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepFile, readKept, saveFile } from "./files.js";

const data = Buffer.from("png").toString("base64");

describe("files", () => {
  let tmp: string;
  let cache: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-files-"));
    cache = path.join(tmp, "cache");
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("keeps a file private under the room's folder", () => {
    const file = saveFile(cache, "room:abc", "shot 1.png", data);
    expect(path.dirname(path.dirname(file))).toBe(cache);
    expect(path.basename(file)).toMatch(/^[0-9a-f]{8}-shot_1\.png$/);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf8")).toBe("png");
  });

  it("does not let a name or room id leave the cache", () => {
    const file = saveFile(cache, "../../x", "../../.bashrc", data);
    expect(path.relative(cache, file).split(path.sep)).toHaveLength(2);
    expect(path.basename(file)).toMatch(/-bashrc$/);
  });

  it("keeps a copy of an agent's file and reads back only what is in the cache", () => {
    const source = path.join(tmp, "Отчет 1.pdf");
    fs.writeFileSync(source, "pdf");
    const kept = keepFile(cache, "r", source);
    expect(path.basename(kept)).toMatch(/^[0-9a-f]{8}-Отчет_1\.pdf$/);
    expect(readKept(cache, kept)).toBe(Buffer.from("pdf").toString("base64"));

    const link = path.join(path.dirname(kept), "link");
    fs.symlinkSync(source, link);
    for (const file of [source, link, path.dirname(kept)]) {
      expect(() => readKept(cache, file)).toThrow("not a file kept");
    }
    expect(() => keepFile(cache, "r", tmp)).toThrow("not a file");
    expect(() => keepFile(cache, "r", path.join(tmp, "nope"))).toThrow("no such file");
  });

  it("refuses empty and oversized files", () => {
    expect(() => saveFile(cache, "r", "a.png", "")).toThrow("empty");
    expect(() => saveFile(cache, "r", "a.png", "A".repeat(MAX_FILE_BYTES * 2))).toThrow("at most");
  });

});
