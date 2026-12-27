import { useEffect, useState } from "react";
import { fileName } from "../../renderer/attachments.js";

// A kept path never changes its content, so a picture is fetched once across room switches.
const CACHE_LIMIT = 30;
const cache = new Map<string, Promise<string>>();

export function loadImage(path: string, type: string): Promise<string> {
  let url = cache.get(path);
  if (!url) {
    url = window.tavern.call("get_file", { path }).then((result) => `data:${type};base64,${(result as { data: string }).data}`);
    cache.set(path, url);
    url.catch(() => cache.delete(path));
    if (cache.size > CACHE_LIMIT) {
      cache.delete(cache.keys().next().value as string);
    }
  }
  return url;
}

/** A thumbnail of a kept picture; a click shows it full width. The Save button stays the fallback. */
export function ImagePreview({ path, type, connected }: { path: string; type: string; connected: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [broken, setBroken] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a reconnect retries a failed fetch
  useEffect(() => {
    let live = true;
    loadImage(path, type).then(
      (url) => live && setSrc(url),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [path, type, connected]);

  if (!src || broken) {
    return null;
  }
  return (
    <button type="button" className={`preview${large ? " large" : ""}`} aria-expanded={large} title={large ? "Shrink" : "Enlarge"} onClick={() => setLarge(!large)}>
      <img src={src} alt={fileName(path)} onError={() => setBroken(true)} />
    </button>
  );
}
