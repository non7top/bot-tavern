import { ALL_HANDLE, HUB_PEER_NAME, USER_HANDLE } from "./types.js";

export const RESERVED_HANDLES: ReadonlySet<string> = new Set([ALL_HANDLE, USER_HANDLE, HUB_PEER_NAME]);

/** A session name made safe to type after "@". */
export function toHandle(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return slug || "peer";
}

const suffixOf = (sessionId: string) => sessionId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4) || "x";

/** One handle per session, unique and independent of input order. Clashes and reserved words get a sessionId suffix. */
/** True when a room's members work in more than one project, so each one needs its project named. */
export function mixedProjects(peers: readonly { project: string }[]): boolean {
  return new Set(peers.map((peer) => peer.project)).size > 1;
}

export function assignHandles(
  peers: ReadonlyArray<{ sessionId: string; name: string }>,
  reserved: ReadonlySet<string> = RESERVED_HANDLES,
): Map<string, string> {
  const sorted = [...peers].sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
  const uses = new Map<string, number>();
  for (const peer of sorted) {
    const base = toHandle(peer.name);
    uses.set(base, (uses.get(base) ?? 0) + 1);
  }
  const taken = new Set(reserved);
  const result = new Map<string, string>();
  for (const peer of sorted) {
    const base = toHandle(peer.name);
    let handle = uses.get(base) === 1 && !reserved.has(base) ? base : `${base}-${suffixOf(peer.sessionId)}`;
    for (let n = 2; taken.has(handle); n++) {
      handle = `${base}-${suffixOf(peer.sessionId)}-${n}`;
    }
    taken.add(handle);
    result.set(peer.sessionId, handle);
  }
  return result;
}
