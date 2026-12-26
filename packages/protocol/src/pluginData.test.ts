import { describe, expect, it } from "vitest";
import { LineSplitter, MAX_LINE_BYTES } from "./framing.js";
import {
  GLOBAL_PROJECT_ID,
  MAX_PLUGIN_DATA_BYTES,
  PluginDataError,
  validatePluginData,
  validatePluginId,
  validateProjectId,
} from "./pluginData.js";

describe("pluginData validation", () => {
  it("accepts safe plugin and project ids", () => {
    expect(validatePluginId("kanban")).toBe("kanban");
    expect(validatePluginId("plugin_1-alpha")).toBe("plugin_1-alpha");
    expect(validateProjectId(GLOBAL_PROJECT_ID)).toBe("_global");
    expect(validateProjectId("550e8400-e29b-41d4-a716-446655440000")).toBe("550e8400-e29b-41d4-a716-446655440000");
  });

  it("rejects empty, uppercase, reserved, traversal, leading-dash, and oversized ids", () => {
    for (const bad of [
      "",
      ".",
      "..",
      "../etc",
      "a/b",
      "a\\b",
      "-flag",
      "has space",
      "a.b",
      "Kanban",
      "con",
      "nul",
      "aux",
      "prn",
      "com1",
      "lpt9",
      "a".repeat(65),
    ]) {
      expect(() => validatePluginId(bad)).toThrow(PluginDataError);
      expect(() => validateProjectId(bad)).toThrow(PluginDataError);
    }
  });

  it("validates JSON-serializable payloads and UTF-8 byte caps", () => {
    expect(validatePluginData({ ok: true, list: [1, null, "x"] })).toEqual({
      json: '{"ok":true,"list":[1,null,"x"]}',
      bytes: 31,
    });
    expect(validatePluginData(null)).toEqual({ json: "null", bytes: 4 });
    expect(() => validatePluginData(undefined)).toThrow(PluginDataError);
    expect(() => validatePluginData(1n)).toThrow(PluginDataError);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => validatePluginData(circular)).toThrow(PluginDataError);

    const atLimit = "a".repeat(MAX_PLUGIN_DATA_BYTES - 2);
    expect(validatePluginData(atLimit).bytes).toBe(MAX_PLUGIN_DATA_BYTES);

    const overAscii = "a".repeat(MAX_PLUGIN_DATA_BYTES - 1);
    expect(() => validatePluginData(overAscii)).toThrow(PluginDataError);

    // Multi-byte characters count by UTF-8 bytes, not string length.
    const overUtf8 = "\u00e9".repeat(Math.floor(MAX_PLUGIN_DATA_BYTES / 2));
    expect(() => validatePluginData(overUtf8)).toThrow(PluginDataError);
  });

  it("keeps a max-size plugin data RPC line well under MAX_LINE_BYTES", () => {
    expect(MAX_PLUGIN_DATA_BYTES).toBeLessThan(MAX_LINE_BYTES);
    const data = "a".repeat(MAX_PLUGIN_DATA_BYTES - 2);
    const frame = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "set_plugin_data",
      params: { pluginId: "kanban", projectId: "proj-1", data, expectedRevision: 0 },
    });
    expect(Buffer.byteLength(frame, "utf-8")).toBeLessThan(MAX_LINE_BYTES);
    const splitter = new LineSplitter();
    expect(splitter.push(Buffer.from(`${frame}\n`))).toEqual([frame]);
  });
});
