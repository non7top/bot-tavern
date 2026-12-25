export function toBase64(bytes: Uint8Array): string {
  let text = "";
  // In slices: spreading a large array into one call overflows the stack.
  for (let start = 0; start < bytes.length; start += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(text);
}

export function appendPath(text: string, path: string): string {
  const before = text.trimEnd();
  return `${before}${before ? " " : ""}${path} `;
}

const KEPT = /\/[^\s"'`()<>[\]]*\/\.local\/bot-tavern\/cache\/[\p{L}\p{N}._-]+\/[\p{L}\p{N}._-]*[\p{L}\p{N}_-]/gu;

/** The files the hub keeps that a message points at. */
export function keptPaths(content: string): string[] {
  return [...new Set(content.match(KEPT) ?? [])];
}

/** The file's own name, without the prefix the hub put on it. */
export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/^[0-9a-f]{8}-/, "");
}

export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}
