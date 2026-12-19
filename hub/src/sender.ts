import fs from "node:fs";
import type { PeerInfo, Sender } from "@bot-tavern/protocol";
import type { RoomState } from "@bot-tavern/hub-core";
import type { Registry } from "./registry.js";

/** What the socket layer knows about an inbound frame. Only `peerPid` comes from the kernel; the claim is the sender's own text. */
export interface InboundFacts {
  claimedSender: string | null;
  peerPid: number | null;
}

export interface Resolution {
  sender: Sender;
  room: RoomState | null;
}

const MAX_ANCESTORS = 64;

/** Parent pid from /proc, or null when the process is gone or unreadable. */
export function procParent(pid: number): number | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf-8");
    // The command name is parenthesised and may contain spaces and parentheses.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ppid = Number(fields[1]);
    return Number.isInteger(ppid) && ppid > 0 ? ppid : null;
  } catch {
    return null;
  }
}

const unresolved = (claimed: string | null): Resolution => ({
  sender: { handle: "unresolved", name: claimed ?? "unresolved", sessionId: null, trust: "unresolved" },
  room: null,
});

const asSender = (peer: PeerInfo, trust: Sender["trust"]): Sender => ({
  handle: peer.handle,
  name: peer.name,
  sessionId: peer.sessionId,
  trust,
});

/**
 * Who sent a frame. Verified means the socket credentials (or one of the credential holder's ancestors,
 * for a tool process an agent spawned) matched a live session. A name match alone is only "claimed".
 */
export function resolveSender(
  facts: InboundFacts,
  registry: Registry,
  selfPid: number,
  parentOf: (pid: number) => number | null = procParent,
): Resolution {
  if (facts.peerPid !== null) {
    let pid: number | null = facts.peerPid;
    for (let depth = 0; pid !== null && pid > 1 && pid !== selfPid && depth < MAX_ANCESTORS; depth++) {
      const hit = registry.findByPid(pid);
      if (hit) {
        return { sender: asSender(hit.peer, "verified"), room: hit.room };
      }
      pid = parentOf(pid);
    }
  }
  if (facts.claimedSender) {
    const matches = registry.findByName(facts.claimedSender);
    const [only] = matches;
    if (only && matches.length === 1) {
      return { sender: asSender(only.peer, "claimed"), room: only.room };
    }
  }
  return unresolved(facts.claimedSender);
}
