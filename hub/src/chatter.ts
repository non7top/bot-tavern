import fs from "node:fs";
import type { PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";
import { type ClaudeClient, ClaudeWire } from "claude-chatter";
import type { ScannedSession } from "./registry.js";

function projectPathOf(descriptorFile: unknown): string | null {
  if (typeof descriptorFile !== "string") {
    return null;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(descriptorFile, "utf-8")) as { projectPath?: unknown };
    return typeof meta.projectPath === "string" && meta.projectPath ? meta.projectPath : null;
  } catch {
    return null;
  }
}

/** Live sessions that can receive a message, read-only from the peer-messaging descriptors. */
export function scanSessions(sessionsDir?: string): ScannedSession[] {
  const sessions: ScannedSession[] = [];
  for (const peer of Object.values(ClaudeWire.scan_sessions(sessionsDir ?? null))) {
    if (!peer.socket) {
      continue;
    }
    sessions.push({
      name: String(peer.name),
      pid: Number(peer.pid),
      sessionId: String(peer.sessionId ?? ""),
      cwd: String(peer.cwd ?? ""),
      projectPath: projectPathOf(peer.descriptorFile),
      status: String(peer.status ?? "active"),
    });
  }
  return sessions;
}

/** Delivers by pid: a session name can clash, a pid cannot. */
export class ChatterTransport implements Transport {
  constructor(private readonly client: ClaudeClient) {}

  async send(peer: PeerInfo, text: string): Promise<void> {
    const result = await this.client.send_message(String(peer.pid), text);
    if (!result.success) {
      throw new Error(String(result.error ?? "send failed"));
    }
  }
}
