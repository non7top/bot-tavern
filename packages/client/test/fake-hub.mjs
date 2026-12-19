// A minimal hub over stdio, for exercising the spawn endpoint. Exits when it gets `resume_room`.
import readline from "node:readline";

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "authenticate") {
    send({ jsonrpc: "2.0", id: request.id, result: { hubName: "operator" } });
    send({ jsonrpc: "2.0", method: "rooms_snapshot", params: { rooms: [] } });
  } else if (request.method === "list_rooms") {
    send({ jsonrpc: "2.0", id: request.id, result: { rooms: [] } });
  } else if (request.method === "resume_room") {
    process.exit(0);
  }
});
