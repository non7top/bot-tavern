import { describe, expect, it } from "vitest";
import { CHAT_COMMAND_NAMES, CHAT_EVENT_NAMES, COMMAND_NAMES, EVENT_NAMES } from "./rpc.js";

describe("protocol allowlists", () => {
  it("keeps COMMAND_NAMES unique and inclusive of chat and core commands", () => {
    expect(new Set(COMMAND_NAMES).size).toBe(COMMAND_NAMES.length);
    for (const cmd of CHAT_COMMAND_NAMES) {
      expect(COMMAND_NAMES).toContain(cmd);
    }
    for (const coreCmd of [
      "list_projects",
      "add_project",
      "rename_project",
      "remove_project",
      "get_plugin_data",
      "set_plugin_data",
    ] as const) {
      expect(COMMAND_NAMES).toContain(coreCmd);
    }
  });

  it("keeps EVENT_NAMES unique and inclusive of chat and core events", () => {
    expect(new Set(EVENT_NAMES).size).toBe(EVENT_NAMES.length);
    for (const event of CHAT_EVENT_NAMES) {
      expect(EVENT_NAMES).toContain(event);
    }
    expect(EVENT_NAMES).toContain("projects_snapshot");
    expect(EVENT_NAMES).toContain("plugin_data_updated");
  });
});
