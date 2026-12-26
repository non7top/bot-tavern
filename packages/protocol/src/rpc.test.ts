import { describe, expect, it } from "vitest";
import { CHAT_COMMAND_NAMES, CHAT_EVENT_NAMES, type ChatCommandMap, COMMAND_NAMES, type CommandMap, EVENT_NAMES } from "./rpc.js";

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
      "host_invoke",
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
    expect(EVENT_NAMES).toContain("chat_resync");
    expect(EVENT_NAMES).toContain("chat_state_changed");
  });

  it("scopes projectId and machine qualifiers to core-facing contracts", () => {
    const hubCreate: ChatCommandMap["create_room"]["params"] = { title: "room" };
    const coreCreate: CommandMap["create_room"]["params"] = { title: "room", projectId: "p1", machine: "wsl" };
    const coreSend: CommandMap["send_message"]["params"] = { roomId: "/work", text: "hi", machine: "wsl" };
    expect(hubCreate.title).toBe("room");
    expect(coreCreate.projectId).toBe("p1");
    expect(coreSend.machine).toBe("wsl");
  });
});
