import type { Reaction } from "@bot-tavern/protocol";
import { useState } from "react";

const CHOICES = ["\u{1F44D}", "\u{1F44E}", "\u{2705}", "\u{2753}", "\u{1F389}", "\u{1F440}", "\u{1F602}", "\u{2764}\u{FE0F}", "\u{1F525}", "\u{1F926}"];

export function Reactions({ reactions, onReact }: { reactions: Reaction[]; onReact(emoji: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="reactions">
      {reactions.map(({ emoji, by }) => (
        <button key={emoji} type="button" className={by.includes("user") ? "reaction mine" : "reaction"} title={by.join(", ")} onClick={() => onReact(emoji)}>
          {emoji} {by.length}
        </button>
      ))}
      <button type="button" className="reaction" aria-expanded={open} title="React" onClick={() => setOpen(!open)}>
        +
      </button>
      {open &&
        CHOICES.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="reaction"
            aria-label={`React ${emoji}`}
            onClick={() => {
              setOpen(false);
              onReact(emoji);
            }}
          >
            {emoji}
          </button>
        ))}
    </div>
  );
}
