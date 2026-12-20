import { useRef, useState } from "react";
import { applyCompletion, mentionAt, suggestions } from "./mention.js";

interface Props {
  handles: string[];
  disabled: boolean;
  onSend(text: string): void;
}

export function Composer({ handles, disabled, onSend }: Props) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [choice, setChoice] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);

  const mention = mentionAt(text, caret);
  const options = mention ? suggestions(mention.prefix, handles) : [];
  const open = options.length > 0;

  const complete = (handle: string) => {
    if (!mention) {
      return;
    }
    const next = applyCompletion(text, caret, mention.start, handle);
    setText(next.text);
    setCaret(next.caret);
    setChoice(0);
    requestAnimationFrame(() => area.current?.setSelectionRange(next.caret, next.caret));
  };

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
            <li key={handle} className={index === choice ? "active" : ""}>
              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => complete(handle)}>
                @{handle}
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area}
        value={text}
        rows={3}
        placeholder="Message the room. @name or @all to address someone."
        onChange={(event) => {
          setText(event.target.value);
          setCaret(event.target.selectionStart);
          setChoice(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={(event) => {
          if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setChoice((choice + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
          } else if (open && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey))) {
            event.preventDefault();
            complete(options[choice] ?? options[0] ?? "");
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
