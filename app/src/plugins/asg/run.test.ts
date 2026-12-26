import { describe, expect, it } from "vitest";
import { asgCommand, type Command, readReply, runAsg } from "./run.js";

const search = { op: "search", query: "it's $(here)" } as const;

describe("asgCommand", () => {
  it("passes the query as one argument where no shell is involved", () => {
    const { command, args } = asgCommand({ kind: "local" }, search);
    expect(command).toBe("agent-session-grep");
    expect(args.slice(0, 3)).toEqual(["--robot", "search", "it's $(here)"]);
  });

  it("keeps arguments positional for wsl and quotes them for ssh", () => {
    const wsl = asgCommand({ kind: "wsl", distro: "dev" }, search);
    expect(wsl.args.slice(0, 6)).toEqual(["-d", "dev", "-e", "bash", "-lc", "exec 'agent-session-grep' \"$@\""]);
    expect(wsl.args).toContain("it's $(here)");
    const ssh = asgCommand({ kind: "ssh", host: "box" }, search);
    expect(ssh.args.at(-1)).toContain("'it'\\''s $(here)'");
  });
});

describe("sessions", () => {
  it("asks for a page of sessions", () => {
    expect(asgCommand({ kind: "local" }, { op: "sessions", cursor: "c1" }).args).toEqual(["--robot", "sessions", "--max-items", "50", "--cursor", "c1"]);
  });
});

describe("runAsg", () => {
  const never = () => Promise.reject(new Error("must not run"));

  it("refuses a flag-like query, a bad session id and the network port without running anything", async () => {
    for (const request of [{ op: "search", query: "--db" } as const, { op: "context", sessionId: "../x" } as const]) {
      expect(await runAsg({ kind: "local" }, request, never)).toMatchObject({ ok: false, code: "invalid_request" });
    }
    const network = { kind: "network", host: "h", port: 1, client: "c" } as const;
    expect(await runAsg(network, { op: "sync" }, never)).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("returns the data and cursor of a success envelope", async () => {
    let ran: Command | null = null;
    const reply = await runAsg({ kind: "local" }, { op: "search", query: "widget", cursor: "c1" }, async (command) => {
      ran = command;
      return { stdout: '{"ok":true,"data":{"hits":[]},"page":{"next_cursor":"c2"},"warnings":["w"]}', stderr: "", code: 0 };
    });
    expect(reply).toEqual({ ok: true, data: { hits: [] }, nextCursor: "c2", warnings: ["w"] });
    expect((ran as Command | null)?.args).toContain("c1");
  });
});

describe("readReply", () => {
  it("reports the envelope's error, a missing binary and unreadable output", () => {
    const error = '{"ok":false,"error":{"code":"catalog_error","message":"catalog does not exist"}}';
    expect(readReply({ stdout: error, stderr: "", code: 6 })).toEqual({ ok: false, code: "catalog_error", message: "catalog does not exist" });
    expect(readReply({ stdout: "", stderr: "", code: "ENOENT" })).toMatchObject({ code: "not_installed" });
    expect(readReply({ stdout: "boom", stderr: "bad thing", code: 70 })).toMatchObject({ code: "failed", message: "bad thing" });
  });
});
