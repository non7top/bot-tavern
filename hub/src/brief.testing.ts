/** Reads each delivery's payload header back as a short `[From: ...]` line, for one-line bodies. */
export const brief = (text: string) =>
  text.replace(/^([^\n]*)\n\n-- \n%tavern (\{[^\n]*"type":"message"[^\n]*\})((?:\n%tavern [^\n]*)*)/gm, (_, body: string, json: string, rest: string) => {
    const { from, to, for_you } = JSON.parse(json) as { from: string; to: string; for_you?: boolean };
    const note = for_you === false ? "\n(not addressed to you; reply only if it needs your input)" : "";
    return `[From: ${from} -> @${to}] ${body}${note}${rest}`;
  });
