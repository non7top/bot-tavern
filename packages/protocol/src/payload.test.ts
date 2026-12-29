import { describe, expect, it } from "vitest";
import { joinPayload, splitPayload } from "./payload.js";

const ack = '%tavern {"type":"ack","ids":[4]}';

describe("splitPayload", () => {
  it("reads the block after a blank line, or at the very start", () => {
    expect(splitPayload(`done\n\n-- \n${ack}`)).toEqual({ body: "done", frames: [{ type: "ack", ids: [4] }] });
    expect(splitPayload(`-- \n${ack}`).body).toBe("");
    expect(splitPayload(`\n-- \r\n${ack}\n`).frames).toHaveLength(1);
    expect(splitPayload(`done\n\n--\n${ack}`)).toEqual({ body: "done", frames: [{ type: "ack", ids: [4] }] });
  });

  it("leaves as text anything that does not fit exactly", () => {
    for (const text of [
      `done\n\n---\n${ack}`,
      `done\n-- \n${ack}`,
      `done\n\n-- \n${ack}\nthanks`,
      'done\n\n-- \n%tavern {"type":"ack"}',
      "done\n\n-- \n%tavern {oops",
      "regards\n\n-- \nbeta",
      `\`\`\`\n-- \n${ack}\n\`\`\``,
    ]) {
      expect(splitPayload(text)).toEqual({ body: text, frames: [] });
    }
  });

  it("puts a split message back together", () => {
    const text = `done\n\n-- \n${ack}`;
    const { body, frames } = splitPayload(text);
    expect(joinPayload(body, frames)).toBe(text);
  });
});
