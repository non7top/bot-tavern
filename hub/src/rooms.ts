import fs from "node:fs";
import path from "node:path";

export interface CustomRoom {
  id: string;
  title: string;
  /** Registry session keys of the invited agents, running or not. */
  members: string[];
  closed: boolean;
}

function isRoom(value: unknown): value is CustomRoom {
  const room = value as CustomRoom | null;
  return (
    typeof room?.id === "string" &&
    typeof room.title === "string" &&
    typeof room.closed === "boolean" &&
    Array.isArray(room.members) &&
    room.members.every((member) => typeof member === "string")
  );
}

export function loadCustomRooms(file: string): CustomRoom[] {
  let saved: unknown;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw new Error(`cannot read ${file}: ${(error as Error).message}`);
  }
  if (!Array.isArray(saved) || !saved.every(isRoom)) {
    throw new Error(`${file} is not a list of rooms`);
  }
  return saved;
}

/** Writes through a temp file so a crash never leaves half a file. */
export function saveCustomRooms(file: string, rooms: CustomRoom[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(rooms, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}
