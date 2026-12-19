// Stand-in agent for the integration test: a peer-messaging session that reports what it receives
// and sends each stdin line to the hub. Usage: node agent.mjs <session-name> <project-path>
import readline from "node:readline";
import { ClaudeClient } from "claude-chatter";

const [name, projectPath] = process.argv.slice(2);
const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

const client = new ClaudeClient({
  session_name: name,
  project_path: projectPath,
  enable_storage: false,
  on_inbound_message: (event) => emit({ kind: "inbound", content: String(event.content) }),
});
client.register_session_descriptor(name, "bg");
void client.start_bridge_listener();
setTimeout(() => emit({ kind: "ready", pid: process.pid }), 200);

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const result = await client.send_message("operator", line);
  emit({ kind: "sent", success: result.success, error: result.error ?? null });
});

process.on("SIGTERM", async () => {
  await client.stop_bridge_listener();
  client.cleanup_session_descriptor();
  client.cleanup_socket();
  process.exit(0);
});
