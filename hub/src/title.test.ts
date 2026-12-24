import { afterEach, describe, expect, it, vi } from "vitest";
import { formatTitle, startTitle } from "./title.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("formatTitle", () => {
  it("names the hub and counts clients and agents", () => {
    expect(formatTitle("bot-tavern-hub", { clients: 2, agents: 3 })).toBe("bot-tavern-hub - 2 clients, 3 agents");
    expect(formatTitle("bot-tavern-hub", { clients: 1, agents: 1 })).toBe("bot-tavern-hub - 1 client, 1 agent");
    expect(formatTitle("bot-tavern-hub", { clients: 0, agents: 0 })).toBe("bot-tavern-hub - 0 clients, 0 agents");
  });
});

describe("startTitle", () => {
  it("writes nothing when the output is not a terminal", () => {
    const out = { isTTY: false, write: vi.fn() };
    startTitle("hub", () => ({ clients: 0, agents: 0 }), out)();
    expect(out.write).not.toHaveBeenCalled();
  });

  it("sets the title at once and again only when the counts change", () => {
    vi.useFakeTimers();
    const out = { isTTY: true, write: vi.fn() };
    const counts = { clients: 0, agents: 0 };
    const stop = startTitle("hub", () => counts, out, 1000);
    expect(out.write).toHaveBeenCalledTimes(1);
    expect(out.write).toHaveBeenLastCalledWith("\x1b]0;hub - 0 clients, 0 agents\x07");

    vi.advanceTimersByTime(3000);
    expect(out.write).toHaveBeenCalledTimes(1);

    counts.agents = 2;
    vi.advanceTimersByTime(1000);
    expect(out.write).toHaveBeenCalledTimes(2);
    expect(out.write).toHaveBeenLastCalledWith("\x1b]0;hub - 0 clients, 2 agents\x07");

    stop();
    counts.clients = 1;
    vi.advanceTimersByTime(5000);
    expect(out.write).toHaveBeenCalledTimes(2);
  });
});
