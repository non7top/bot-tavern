import fs from "node:fs";
import path from "node:path";
import type { Endpoint } from "@bot-tavern/client";

export type LogLevel = "INFO" | "WARNING" | "ERROR";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Same line shape as the hub's and claude-chatter's, so logs from both sides read alike. */
export function formatLogLine(level: LogLevel, message: string, pid: number, now: Date = new Date()): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())},${pad(now.getMilliseconds(), 3)}`;
  return `${date} ${time} [${level}] [pid=${pid}] ${message}`;
}

/** Appends to a file (mode 0600) and echoes to a second sink; a failing disk never breaks the app. */
export class AppLog {
  constructor(
    private readonly file: string,
    private readonly echo: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
  ) {}

  write(level: LogLevel, message: string): void {
    const line = formatLogLine(level, message, process.pid);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, `${line}\n`, { mode: 0o600 });
    } catch {
      // The echo below still shows it.
    }
    this.echo(line);
  }

  info(message: string): void {
    this.write("INFO", message);
  }

  error(message: string): void {
    this.write("ERROR", message);
  }
}

/** wsl.exe writes its own messages as UTF-16, which arrives as text with a NUL between letters. */
export function cleanChildText(text: string): string {
  return text.replaceAll("\0", "").replaceAll("\r", "");
}

/** The last few lines a hub process wrote to stderr, to show next to "process exited". */
export class StderrTail {
  private lines: string[] = [];

  constructor(private readonly keep = 5) {}

  push(text: string): string[] {
    const fresh = cleanChildText(text)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    this.lines = [...this.lines, ...fresh].slice(-this.keep);
    return fresh;
  }

  clear(): void {
    this.lines = [];
  }

  text(): string {
    return this.lines.join(" | ");
  }
}

/** What an endpoint is, for the log. Never includes the hub key or the app's key. */
export function describeEndpoint(endpoint: Endpoint): string {
  switch (endpoint.kind) {
    case "spawn":
      return `run ${[endpoint.command, ...(endpoint.args ?? [])].join(" ")}`;
    case "socket":
      return `socket ${endpoint.path}`;
    case "noise":
      return `encrypted port ${endpoint.host}:${endpoint.port} as ${endpoint.name ?? "unnamed"}`;
  }
}

/** The text for a disconnected status: the reason, then what the process said last. */
export function withTail(detail: string | undefined, tail: string): string | undefined {
  if (!tail) {
    return detail;
  }
  return detail ? `${detail}: ${tail}` : tail;
}
