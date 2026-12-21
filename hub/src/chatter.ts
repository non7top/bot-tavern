import fs from "node:fs";
import type { PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";
import { type ClaudeClient, ClaudeWire } from "claude-chatter";
import type { ScannedSession } from "./registry.js";

interface DescriptorFacts {
  projectPath: string | null;
  agent: string;
}

/**
 * The label is the descriptor's own `agent`. Without one, only an interactive session is called `claude`: bridges written
 * before the field existed carry Claude Code's version fields too, so the library's shape check would mislabel them.
 */
export function descriptorFacts(descriptorFile: unknown): DescriptorFacts {
  const none: DescriptorFacts = { projectPath: null, agent: "unknown" };
  if (typeof descriptorFile !== "string") {
    return none;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(descriptorFile, "utf-8")) as { projectPath?: unknown; agent?: unknown; kind?: unknown };
    const agent = typeof meta.agent === "string" && meta.agent ? meta.agent : meta.kind === "interactive" ? "claude" : "unknown";
    return { projectPath: typeof meta.projectPath === "string" && meta.projectPath ? meta.projectPath : null, agent };
  } catch {
    return none;
  }
}

/** Live sessions that can receive a message, read-only from the peer-messaging descriptors. */
export function scanSessions(sessionsDir?: string): ScannedSession[] {
  const sessions: ScannedSession[] = [];
  for (const peer of Object.values(ClaudeWire.scan_sessions(sessionsDir ?? null))) {
    if (!peer.socket) {
      continue;
    }
    const facts = descriptorFacts(peer.descriptorFile);
    sessions.push({
      name: String(peer.name),
      pid: Number(peer.pid),
      sessionId: String(peer.sessionId ?? ""),
      cwd: String(peer.cwd ?? ""),
      projectPath: facts.projectPath,
      agent: facts.agent,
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
