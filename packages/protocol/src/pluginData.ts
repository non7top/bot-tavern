import { MAX_LINE_BYTES } from "./framing.js";

/** Fits comfortably inside one protocol line (`MAX_LINE_BYTES`) alongside the JSON-RPC envelope. */
export const MAX_PLUGIN_DATA_BYTES = 1024 * 1024;
export const GLOBAL_PROJECT_ID = "_global";

const SAFE_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const encoder = new TextEncoder();

export interface PluginDataEntry {
  pluginId: string;
  projectId: string;
  revision: number;
  data: unknown;
  updatedAt: number;
}

export class PluginDataError extends Error {}

function validateId(value: string, what: string): string {
  if (!SAFE_ID.test(value)) {
    throw new PluginDataError(`${what} must be 1 to 64 characters of A-Z, a-z, 0-9, _ or - and may not start with -`);
  }
  return value;
}

export const validatePluginId = (pluginId: string): string => validateId(pluginId, "pluginId");

export const validateProjectId = (projectId: string): string => validateId(projectId, "projectId");

/** Serializes `data` and checks that its UTF-8 size fits within `MAX_PLUGIN_DATA_BYTES` (and under `MAX_LINE_BYTES`). */
export function validatePluginData(data: unknown): { json: string; bytes: number } {
  if (data === undefined) {
    throw new PluginDataError("plugin data must be JSON-serializable (got undefined)");
  }
  let json: string | undefined;
  try {
    json = JSON.stringify(data);
  } catch (error) {
    throw new PluginDataError(error instanceof Error ? error.message : "plugin data is not JSON-serializable");
  }
  if (typeof json !== "string") {
    throw new PluginDataError("plugin data must be JSON-serializable");
  }
  const bytes = encoder.encode(json).byteLength;
  if (bytes > MAX_PLUGIN_DATA_BYTES || bytes >= MAX_LINE_BYTES) {
    throw new PluginDataError(`plugin data exceeds ${MAX_PLUGIN_DATA_BYTES} bytes`);
  }
  return { json, bytes };
}
