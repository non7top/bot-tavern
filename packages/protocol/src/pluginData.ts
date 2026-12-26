/** Fits comfortably inside one protocol line (`MAX_LINE_BYTES` = 8 MiB) alongside the JSON-RPC envelope. */
export const MAX_PLUGIN_DATA_BYTES = 1024 * 1024;
export const GLOBAL_PROJECT_ID = "_global";

const SAFE_ID = /^[a-z0-9_][a-z0-9_-]{0,63}$/;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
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
  if (!SAFE_ID.test(value) || WINDOWS_RESERVED.test(value)) {
    throw new PluginDataError(
      `${what} must be 1 to 64 lowercase characters of a-z, 0-9, _ or -, may not start with -, and may not be a reserved device name`,
    );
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
  if (bytes > MAX_PLUGIN_DATA_BYTES) {
    throw new PluginDataError(`plugin data exceeds ${MAX_PLUGIN_DATA_BYTES} bytes`);
  }
  return { json, bytes };
}
