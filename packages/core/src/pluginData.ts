import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type PluginDataEntry,
  PluginDataError,
  validatePluginData,
  validatePluginId,
  validateProjectId,
} from "@bot-tavern/protocol";
import { CoreError, ERR_CONFLICT, ERR_INVALID } from "./errors.js";

function isEntry(value: unknown): value is PluginDataEntry {
  const entry = value as PluginDataEntry | null;
  return (
    typeof entry?.pluginId === "string" &&
    typeof entry.projectId === "string" &&
    typeof entry.revision === "number" &&
    Number.isInteger(entry.revision) &&
    entry.revision >= 1 &&
    "data" in entry &&
    typeof entry.updatedAt === "number"
  );
}

/** Atomic per-(pluginId, projectId) JSON store with path-safe ids, revision CAS, and protocol size limit. */
export class PluginDataStore {
  private readonly memory = new Map<string, PluginDataEntry>();

  constructor(private readonly dir?: string) {}

  get(pluginId: string, projectId: string): PluginDataEntry | null {
    const ids = this.safeIds(pluginId, projectId);
    if (!this.dir) {
      const cached = this.memory.get(this.key(ids.pluginId, ids.projectId));
      return cached ? structuredClone(cached) : null;
    }
    return this.readFile(this.entryPath(ids.pluginId, ids.projectId));
  }

  /** Whether any plugin has stored something for this project. */
  has(projectId: string): boolean {
    const id = validateProjectId(projectId);
    if (!this.dir) {
      return [...this.memory.values()].some((entry) => entry.projectId === id);
    }
    let plugins: string[];
    try {
      plugins = fs.readdirSync(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return false;
      }
      throw error;
    }
    return plugins.some((plugin) => fs.existsSync(path.join(this.dir as string, plugin, `${id}.json`)));
  }

  set(
    pluginId: string,
    projectId: string,
    data: unknown,
    expectedRevision: number,
    now = Date.now(),
  ): PluginDataEntry {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      throw new CoreError(ERR_INVALID, "expectedRevision must be a non-negative integer");
    }
    const ids = this.safeIds(pluginId, projectId);
    let json: string;
    try {
      json = validatePluginData(data).json;
    } catch (error) {
      throw new CoreError(ERR_INVALID, error instanceof Error ? error.message : String(error));
    }
    const current = this.get(ids.pluginId, ids.projectId);
    const currentRevision = current?.revision ?? 0;
    if (expectedRevision !== currentRevision) {
      throw new CoreError(
        ERR_CONFLICT,
        `revision mismatch for ${ids.pluginId}/${ids.projectId}: expected ${expectedRevision}, got ${currentRevision}`,
      );
    }
    const entry: PluginDataEntry = {
      pluginId: ids.pluginId,
      projectId: ids.projectId,
      revision: currentRevision + 1,
      data: JSON.parse(json),
      updatedAt: now,
    };
    if (!this.dir) {
      this.memory.set(this.key(ids.pluginId, ids.projectId), structuredClone(entry));
      return entry;
    }
    const file = this.entryPath(ids.pluginId, ids.projectId);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
    return entry;
  }

  private safeIds(pluginId: string, projectId: string): { pluginId: string; projectId: string } {
    try {
      return { pluginId: validatePluginId(pluginId), projectId: validateProjectId(projectId) };
    } catch (error) {
      throw new CoreError(ERR_INVALID, error instanceof PluginDataError ? error.message : String(error));
    }
  }

  private key(pluginId: string, projectId: string): string {
    return `${pluginId}\0${projectId}`;
  }

  private entryPath(pluginId: string, projectId: string): string {
    return path.join(this.dir as string, pluginId, `${projectId}.json`);
  }

  private readFile(file: string): PluginDataEntry | null {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw new Error(`cannot read ${file}: ${(error as Error).message}`);
    }
    if (!isEntry(raw)) {
      throw new Error(`${file} is not a valid plugin data entry`);
    }
    return raw;
  }
}
