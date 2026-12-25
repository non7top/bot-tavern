import { type ChatMessage, formatFrame, PAYLOAD_SEPARATOR, type PayloadFrame } from "@bot-tavern/protocol";

export function Payload({ message, frames }: { message: ChatMessage; frames: PayloadFrame[] }) {
  const header: PayloadFrame = { type: "message", id: message.ref ?? 0, from: message.sender.handle, to: message.target };
  return (
    <>
      {frames.map(
        (frame) =>
          frame.type === "file" &&
          frame.error && (
            <div key={frame.path} className="failures">
              File not attached: {frame.path} ({frame.error})
            </div>
          ),
      )}
      <details className="payload">
        <summary>payload</summary>
        <pre>{[PAYLOAD_SEPARATOR, ...[header, ...frames].map(formatFrame)].join("\n")}</pre>
      </details>
    </>
  );
}
