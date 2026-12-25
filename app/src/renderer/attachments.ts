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
