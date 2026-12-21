import type { PeerInfo } from "@bot-tavern/protocol";

export interface AgentLook {
  /** The name of the agent app. */
  name: string;
  /** One or two letters shown in the icon. */
  glyph: string;
  color: string;
}

const LOOKS: Record<string, AgentLook> = {
  claude: { name: "Claude Code", glyph: "C", color: "#c96442" },
  opencode: { name: "opencode", glyph: "oc", color: "#3b7a57" },
  agy: { name: "Antigravity", glyph: "A", color: "#4a6fd1" },
};

const UNKNOWN: AgentLook = { name: "unknown agent", glyph: "?", color: "#5b6270" };

export function agentLook(label: string | undefined): AgentLook {
  return (label && LOOKS[label]) || UNKNOWN;
}

/** The tooltip lines for a session: app, state, process and role. */
export function peerDetails(peer: PeerInfo): string {
  const lines = [`${agentLook(peer.agent).name} - ${peer.muted ? "muted" : peer.status}`, `session ${peer.name}, pid ${peer.pid}`];
  if (peer.rolePrompt.trim()) {
    lines.push(`Role: ${peer.rolePrompt.trim()}`);
  }
  return lines.join("\n");
}
