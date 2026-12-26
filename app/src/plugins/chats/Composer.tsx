import { MAX_FILE_BYTES } from "@bot-tavern/protocol";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { appendPath, toBase64 } from "../../renderer/attachments.js";
import { applyCompletion, insertMention, mentionAt, suggestions } from "../../renderer/mention.js";

export interface ComposerHandle {
  /** Puts `@handle ` at the caret and focuses the box, for a click on a name. */
  mention(handle: string): void;
}

interface Props {
  roomId: string;
  handles: string[];
  onSend(text: string): void;
  ref?: Ref<ComposerHandle>;
}

export function Composer({ roomId, handles, onSend, ref }: Props) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [choice, setChoice] = useState(0);
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = useRef(roomId);
  shown.current = roomId;

  const attach = async (files: File[]) => {
    const room = shown.current;
    setProblem(null);
    setUploading((n) => n + files.length);
    for (const file of files) {
      try {
        if (file.size > MAX_FILE_BYTES) {
          throw new Error(`${file.name} is over ${MAX_FILE_BYTES / 1024 / 1024} MB`);
        }
        const data = toBase64(new Uint8Array(await file.arrayBuffer()));
        const { path } = (await window.tavern.call("put_file", { roomId: room, name: file.name, data })) as { path: string };
        // The person may have moved to another room meanwhile; the path belongs to the first one.
        if (shown.current === room) {
          setText((current) => appendPath(current, path));
        }
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  // Files dropped anywhere in the window go to the open chat; other drags, such as moving an agent, pass through.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attach reads the room from a ref
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
      }
    };
    const drop = (event: DragEvent) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) {
        event.preventDefault();
        void attach(files);
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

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
    if (body && uploading === 0) {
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
      {(uploading > 0 || problem) && <p className={problem ? "attach-note problem" : "attach-note hint"}>{problem ?? "Attaching..."}</p>}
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
        onPaste={(event) => {
          const files = [...event.clipboardData.files];
          if (files.length > 0) {
            event.preventDefault();
            void attach(files);
          }
        }}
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
      <button type="button" className="send" disabled={!text.trim() || uploading > 0} onClick={submit}>
        Send
      </button>
    </div>
  );
}
