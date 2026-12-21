export type LogLevel = "INFO" | "WARNING" | "ERROR";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Same shape as claude-chatter's lines, so the hub's own lines sit evenly among the library's. */
export function formatLogLine(level: LogLevel, message: string, pid: number, now: Date = new Date()): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())},${pad(now.getMilliseconds(), 3)}`;
  return `${date} ${time} [${level}] [pid=${pid}] ${message}`;
}

export function log(level: LogLevel, message: string): void {
  process.stderr.write(`${formatLogLine(level, message, process.pid)}\n`);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
