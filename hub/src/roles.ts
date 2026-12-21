import fs from "node:fs";
import path from "node:path";
import type { AgentRoles } from "@bot-tavern/protocol";

/** Starting roles, keyed by the label a session's descriptor carries; the user's saved roles replace them. */
export const DEFAULT_AGENT_ROLES: AgentRoles = {
  claude: "Technical work: coding, architecture and repository housekeeping.",
  opencode: "Hands-on security and cyber tasks, and work the other agents decline or fail at.",
  agy: "Prose and documentation, and acting as a peer who reviews and questions the others' plans.",
};

export function loadAgentRoles(file: string): AgentRoles {
  let saved: unknown;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ...DEFAULT_AGENT_ROLES };
    }
    throw new Error(`cannot read ${file}: ${(error as Error).message}`);
  }
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) {
    throw new Error(`${file} must hold a JSON object of agent label to role text`);
  }
  const roles: AgentRoles = { ...DEFAULT_AGENT_ROLES };
  for (const [agent, role] of Object.entries(saved)) {
    if (typeof role !== "string") {
      throw new Error(`${file}: the role for ${agent} must be a string`);
    }
    roles[agent] = role;
  }
  return roles;
}

/** Writes through a temp file so a crash never leaves half a file. An empty text is kept, so it can switch a default off. */
export function saveAgentRoles(file: string, roles: AgentRoles): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(roles, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}
