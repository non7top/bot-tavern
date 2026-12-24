const OSC_SET_TITLE = (title: string) => `\x1b]0;${title}\x07`;

export interface TitleCounts {
  clients: number;
  agents: number;
}

export function formatTitle(name: string, { clients, agents }: TitleCounts): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${name} - ${plural(clients, "client")}, ${plural(agents, "agent")}`;
}

interface Output {
  isTTY?: boolean;
  write(text: string): unknown;
}

/** Keeps the title of the terminal the hub runs in up to date; does nothing when output is not a terminal. Returns a stop function. */
export function startTitle(name: string, counts: () => TitleCounts, out: Output = process.stdout, everyMs = 1000): () => void {
  if (!out.isTTY) {
    return () => undefined;
  }
  let shown = "";
  const update = () => {
    const title = formatTitle(name, counts());
    if (title !== shown) {
      shown = title;
      out.write(OSC_SET_TITLE(title));
    }
  };
  update();
  const timer = setInterval(update, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
