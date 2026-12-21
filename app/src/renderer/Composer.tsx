import { type Ref, useImperativeHandle, useRef, useState } from "react";
import { applyCompletion, insertMention, mentionAt, suggestions } from "./mention.js";

export interface ComposerHandle {
  /** Puts `@handle ` at the caret and focuses the box, for a click on a name. */
  mention(handle: string): void;
}

interface Props {
  handles: string[];
  disabled: boolean;
  onSend(text: string): void;
  ref?: Ref<ComposerHandle>;
}

export function Composer({ handles, disabled, onSend, ref }: Props) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [choice, setChoice] = useState(0);
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const mention = mentionAt(text, caret);
  const typed = mention ? suggestions(mention.prefix, handles) : [];
  const options = picking ? [...handles, "all", "user"] : typed;
  const open = options.length > 0;

  const place = (next: { text: string; caret: number }) => {
    setText(next.text);
    setCaret(next.caret);
    setChoice(0);
    setPicking(false);
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const complete = (handle: string) => {
    if (picking || !mention) {
      place(insertMention(text, caret, handle));
    } else {
      place(applyCompletion(text, caret, mention.start, handle));
    }
  };

  useImperativeHandle(ref, () => ({ mention: (handle) => place(insertMention(text, area.current?.selectionStart ?? text.length, handle)) }));

  const submit = () => {
    const body = text.trim();
    if (body && !disabled) {
      onSend(body);
      setText("");
      setCaret(0);
    }
  };

  return (
    <div className="composer">
      {open && (
        <ul className="completions">
          {options.map((handle, index) => (
            <li key={handle} className={index === choice && !picking ? "active" : ""}>
              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => complete(handle)}>
                @{handle}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="at"
        title="Address someone: pick a name to put in the message"
        aria-label="Address someone"
        aria-pressed={picking}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPicking(!picking)}
      >
        @
      </button>
      <textarea
        ref={area}
        value={text}
        rows={3}
        placeholder="Message the room. @name or @all to address someone."
        onChange={(event) => {
          setText(event.target.value);
          setCaret(event.target.selectionStart);
          setChoice(0);
          setPicking(false);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={(event) => {
          if (open && !picking && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setChoice((choice + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
          } else if (open && !picking && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey))) {
            event.preventDefault();
            complete(options[choice] ?? options[0] ?? "");
          } else if (event.key === "Escape") {
            setPicking(false);
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <button type="button" className="send" disabled={disabled || !text.trim()} onClick={submit}>
        Send
      </button>
    </div>
  );
}
