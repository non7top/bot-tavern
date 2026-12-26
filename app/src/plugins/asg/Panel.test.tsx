import type { Project, ServerCapabilities } from "@bot-tavern/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CAPABILITIES } from "../../renderer/state.js";
import type { PluginContext } from "../index.js";
import { AsgPanel } from "./Panel.js";
import {
  filterHitsByProject,
  filterSessionsByProject,
  matchesProjectPath,
  type SearchHit,
  type SessionSummary,
} from "./shared.js";

const proj: Project = {
  id: "p1",
  title: "Bot Tavern",
  path: "/work/bot-tavern",
  machine: "wsl",
  archived: false,
  createdAt: 0,
};

function makeContext(overrides: Partial<PluginContext> = {}): PluginContext {
  const capabilities: ServerCapabilities = {
    ...DEFAULT_CAPABILITIES,
    projects: true,
    pluginData: true,
    chat: true,
    hostRunner: true,
  };
  return {
    project: proj,
    rooms: [],
    peers: [],
    pluginData: {
      get: () => null,
      load: async () => null,
      save: async () => ({ pluginId: "asg", projectId: "p1", revision: 1, data: {}, updatedAt: 0 }),
    },
    capabilities,
    openPlugin: vi.fn(),
    invokeHost: vi.fn(async () => ({ ok: true, data: { sessions: [] }, nextCursor: null, warnings: [] })) as PluginContext["invokeHost"],
    call: vi.fn(async () => ({}) as never),
    ...overrides,
  };
}

describe("asg project filtering", () => {
  it("matches exact project paths and subdirectories without matching prefix collisions", () => {
    expect(matchesProjectPath("/work/bot-tavern/", "/work/bot-tavern")).toBe(true);
    expect(matchesProjectPath("/work/bot-tavern/packages/core", "/work/bot-tavern")).toBe(true);
    expect(matchesProjectPath("/work/bot-tavern-2", "/work/bot-tavern")).toBe(false);
    expect(matchesProjectPath(null, "/work/bot-tavern")).toBe(false);
  });

  it("filters sessions and search hits to the project path unless includeAll is enabled", () => {
    const sessions: SessionSummary[] = [
      { id: "ses_v1_a", provider: "claude", title: "In proj", repo: null, working_directory: "/work/bot-tavern/app", last_timestamp: null, message_count: 2 },
      { id: "ses_v1_b", provider: "claude", title: "Other", repo: null, working_directory: "/work/other", last_timestamp: null, message_count: 1 },
    ];
    expect(filterSessionsByProject(sessions, "/work/bot-tavern", false).map((s) => s.id)).toEqual(["ses_v1_a"]);
    expect(filterSessionsByProject(sessions, "/work/bot-tavern", true).map((s) => s.id)).toEqual(["ses_v1_a", "ses_v1_b"]);

    const sessionDirs = new Map(sessions.map((s) => [s.id, s.working_directory]));
    const hits: SearchHit[] = [
      { id: "h1", session_id: "ses_v1_a", text: "match 1" },
      { id: "h2", session_id: "ses_v1_b", text: "match 2" },
    ];
    expect(filterHitsByProject(hits, "/work/bot-tavern", false, sessionDirs).map((h) => h.id)).toEqual(["h1"]);
    expect(filterHitsByProject(hits, "/work/bot-tavern", true, sessionDirs).map((h) => h.id)).toEqual(["h1", "h2"]);
  });

  it("renders All projects toggle for a project context and disables controls over network", () => {
    const projectHtml = renderToStaticMarkup(<AsgPanel context={makeContext()} />);
    expect(projectHtml).toContain("All projects");
    expect(projectHtml).not.toContain('disabled="" title="Reads');

    const networkHtml = renderToStaticMarkup(
      <AsgPanel
        context={makeContext({
          capabilities: { ...DEFAULT_CAPABILITIES, projects: true, pluginData: true, chat: true, hostRunner: false },
        })}
      />,
    );
    expect(networkHtml).toContain('disabled=""');
  });
});
