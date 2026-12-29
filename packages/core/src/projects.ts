import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_PROJECT_TITLE_LENGTH, type Project } from "@bot-tavern/protocol";
import { CoreError, ERR_INVALID, ERR_NOT_FOUND } from "./errors.js";

function isProject(value: unknown): value is Project {
  const p = value as Project | null;
  return (
    typeof p?.id === "string" &&
    typeof p.title === "string" &&
    typeof p.path === "string" &&
    typeof p.machine === "string" &&
    typeof p.archived === "boolean" &&
    typeof p.createdAt === "number"
  );
}

/** Trims trailing slashes while preserving "/" and Windows drive roots like "C:\\". */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new CoreError(ERR_INVALID, "project path must not be empty");
  }
  if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}${trimmed.includes("\\") ? "\\" : "/"}`;
  }
  if (/^[/\\]+$/.test(trimmed)) {
    return trimmed[0] ?? "/";
  }
  return trimmed.replace(/[/\\]+$/, "");
}

function validTitle(raw: string): string {
  const title = raw.trim();
  if (!title || title.length > MAX_PROJECT_TITLE_LENGTH) {
    throw new CoreError(ERR_INVALID, `a project title needs 1 to ${MAX_PROJECT_TITLE_LENGTH} characters`);
  }
  return title;
}

function defaultTitle(projectPath: string): string {
  const base = path.posix.basename(projectPath.replaceAll("\\", "/")) || projectPath;
  return base.slice(0, MAX_PROJECT_TITLE_LENGTH);
}

function atomicWriteJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

/** Atomic JSON store for registered and discovered projects; archived entries stay on disk so scans do not resurrect them. */
export class ProjectStore {
  private projects: Project[] = [];

  constructor(private readonly filePath?: string) {
    if (filePath) {
      this.projects = this.load(filePath);
    }
  }

  list(includeArchived = false): Project[] {
    return this.projects.filter((p) => includeArchived || !p.archived).map((p) => ({ ...p }));
  }

  get(projectId: string): Project | null {
    const found = this.projects.find((p) => p.id === projectId);
    return found ? { ...found } : null;
  }

  findByLocation(rawPath: string, machine = "local"): Project | null {
    const normalized = normalizeProjectPath(rawPath);
    const found = this.projects.find((p) => p.path === normalized && p.machine === machine);
    return found ? { ...found } : null;
  }

  add(input: { path: string; title?: string; machine?: string }, now = Date.now()): Project {
    const normalized = normalizeProjectPath(input.path);
    const machine = (input.machine ?? "local").trim() || "local";
    const existing = this.projects.find((p) => p.path === normalized && p.machine === machine);
    if (existing) {
      existing.archived = false;
      if (input.title !== undefined) {
        existing.title = validTitle(input.title);
      }
      this.persist();
      return { ...existing };
    }
    const project: Project = {
      id: randomUUID(),
      title: input.title !== undefined ? validTitle(input.title) : defaultTitle(normalized),
      path: normalized,
      machine,
      archived: false,
      createdAt: now,
    };
    this.projects.push(project);
    this.persist();
    return { ...project };
  }

  /** Registers a discovered room path if unseen; an archived project stays archived. */
  registerDiscovered(rawPath: string, machine = "local", now = Date.now()): { project: Project; changed: boolean } {
    const normalized = normalizeProjectPath(rawPath);
    const host = machine.trim() || "local";
    const existing = this.projects.find((p) => p.path === normalized && p.machine === host);
    if (existing) {
      return { project: { ...existing }, changed: false };
    }
    const project: Project = {
      id: randomUUID(),
      title: defaultTitle(normalized),
      path: normalized,
      machine: host,
      archived: false,
      createdAt: now,
    };
    this.projects.push(project);
    this.persist();
    return { project: { ...project }, changed: true };
  }

  rename(projectId: string, rawTitle: string): Project {
    const project = this.mustFind(projectId);
    project.title = validTitle(rawTitle);
    this.persist();
    return { ...project };
  }

  /**
   * Repoints a project, renaming it too if it was still called after its directory. Another entry at that path is
   * dropped, so the caller has to know that one holds nothing.
   */
  move(projectId: string, rawPath: string): Project {
    const project = this.mustFind(projectId);
    const to = normalizeProjectPath(rawPath);
    this.projects = this.projects.filter((p) => p === project || p.path !== to || p.machine !== project.machine);
    if (project.title === defaultTitle(project.path)) {
      project.title = defaultTitle(to);
    }
    project.path = to;
    this.persist();
    return { ...project };
  }

  archive(projectId: string): Project {
    const project = this.mustFind(projectId);
    if (!project.archived) {
      project.archived = true;
      this.persist();
    }
    return { ...project };
  }

  private mustFind(projectId: string): Project {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) {
      throw new CoreError(ERR_NOT_FOUND, `no project ${projectId}`);
    }
    return found;
  }

  private load(file: string): Project[] {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw new Error(`cannot read ${file}: ${(error as Error).message}`);
    }
    if (!Array.isArray(raw) || !raw.every(isProject)) {
      throw new Error(`${file} is not a list of projects`);
    }
    return raw.map((p) => ({ ...p }));
  }

  private persist(): void {
    if (this.filePath) {
      atomicWriteJson(this.filePath, this.projects);
    }
  }
}
