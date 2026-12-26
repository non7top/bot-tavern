import { describe, expect, it } from "vitest";
import { aboutLines, connectionView, windowTitle } from "./about.js";

const info = { version: "0.4.0", build: "abc12345", electron: "45.8.2" };

describe("connectionView", () => {
  it("surfaces downstream hub state and detail even while Core is connected", () => {
    expect(connectionView({ connection: { state: "disconnected", detail: "no core" }, chatStates: {} })).toEqual({
      tone: "disconnected",
      label: "disconnected",
      detail: "no core",
    });
    expect(
      connectionView({
        connection: { state: "connected" },
        chatStates: { wsl: { machine: "wsl", state: "disconnected", detail: "ssh exited" } },
      }),
    ).toEqual({
      tone: "disconnected",
      label: "hub disconnected",
      detail: "ssh exited",
    });
    expect(
      connectionView({
        connection: { state: "connected" },
        chatStates: { wsl: { machine: "wsl", state: "connected" } },
      }),
    ).toEqual({ tone: "connected", label: "connected", detail: undefined });
  });
});

describe("aboutLines", () => {
  it("shows the app build and the connected hub's version", () => {
    expect(aboutLines(info, "0.4.0 (abc12345)", true)).toEqual({ app: "app 0.4.0 (abc12345)", hub: "hub 0.4.0 (abc12345)" });
  });

  it("says so when the hub is not connected or reports no version", () => {
    expect(aboutLines(info, undefined, false).hub).toBe("hub not connected");
    expect(aboutLines(info, undefined, true).hub).toBe("hub version not reported");
  });

  it("still renders before the app info has arrived", () => {
    expect(aboutLines(null, undefined, false).app).toBe("app");
  });
});

describe("windowTitle", () => {
  it("formats the base title and prefixes unread counts", () => {
    expect(windowTitle(info, 0)).toBe("bot-tavern 0.4.0 (abc12345)");
    expect(windowTitle(info, 3)).toBe("(3) bot-tavern 0.4.0 (abc12345)");
    expect(windowTitle(null, 0)).toBe("bot-tavern");
    expect(windowTitle(null, 2)).toBe("(2) bot-tavern");
  });
});
