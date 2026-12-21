import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createIdentity } from "@bot-tavern/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppLog, cleanChildText, describeEndpoint, formatLogLine, StderrTail, withTail } from "./appLog.js";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-applog-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("formatLogLine", () => {
  it("starts with the date and time like the hub's lines", () => {
    expect(formatLogLine("INFO", "connecting", 42, new Date(2026, 11, 21, 8, 48, 50, 159))).toBe(
      "2026-12-21 08:48:50,159 [INFO] [pid=42] connecting",
    );
  });
});

describe("AppLog", () => {
  it("appends each line to the file, creating the folder, and echoes it", () => {
    const file = path.join(dir, "logs", "app.log");
    const echoed: string[] = [];
    const log = new AppLog(file, (line) => echoed.push(line));
    log.info("one");
    log.error("two");
    const lines = fs.readFileSync(file, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{3} \[INFO\] \[pid=\d+\] one$/);
    expect(lines[1]).toContain("[ERROR]");
    expect(echoed).toEqual(lines);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("still echoes when the file cannot be written", () => {
    const blocker = path.join(dir, "file");
    fs.writeFileSync(blocker, "x");
    const echoed: string[] = [];
    new AppLog(path.join(blocker, "app.log"), (line) => echoed.push(line)).info("kept");
    expect(echoed).toHaveLength(1);
  });
});

describe("StderrTail", () => {
  it("keeps the last lines, trimmed and without blanks", () => {
    const tail = new StderrTail(3);
    tail.push("a\n\n b \n");
    tail.push("c\nd\n");
    expect(tail.text()).toBe("b | c | d");
    tail.clear();
    expect(tail.text()).toBe("");
  });

  it("reads wsl.exe's UTF-16 text, which arrives with NULs between letters", () => {
    const utf16 = Buffer.from("wsl: command not found\r\n", "utf16le").toString("utf-8");
    expect(cleanChildText(utf16)).toBe("wsl: command not found\n");
    const tail = new StderrTail();
    expect(tail.push(utf16)).toEqual(["wsl: command not found"]);
  });
});

describe("describeEndpoint", () => {
  it("names the command, the socket or the address, and never a key", () => {
    expect(describeEndpoint({ kind: "spawn", command: "wsl.exe", args: ["-e", "npx", "--yes", "bot-tavern-hub", "attach"] })).toBe(
      "run wsl.exe -e npx --yes bot-tavern-hub attach",
    );
    expect(describeEndpoint({ kind: "socket", path: "/run/user/1000/bot-tavern/hub.sock" })).toBe("socket /run/user/1000/bot-tavern/hub.sock");
    const identity = createIdentity().identity;
    const noise = describeEndpoint({ kind: "noise", host: "192.0.2.10", port: 7777, hubKey: "a2V5", identity, name: "bot-tavern-app" });
    expect(noise).toBe("encrypted port 192.0.2.10:7777 as bot-tavern-app");
    expect(noise).not.toContain("a2V5");
    expect(noise).not.toContain(identity.publicKey.toString("base64"));
  });
});

describe("withTail", () => {
  it("adds what the process said after the reason", () => {
    expect(withTail("process exited (1)", "npx: not found")).toBe("process exited (1): npx: not found");
    expect(withTail(undefined, "x")).toBe("x");
    expect(withTail("process exited (1)", "")).toBe("process exited (1)");
    expect(withTail(undefined, "")).toBeUndefined();
  });
});
