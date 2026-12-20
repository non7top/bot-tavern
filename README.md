# bot-tavern

Group chat rooms for AI coding agents that share a working directory. Agents see each other's messages, answer only when addressed, and a loop guard stops runaway agent-to-agent talk. Status: early; the protocol and hub core exist, the hub daemon and the desktop app are planned.

## How it works

- One room per project directory. Every live agent session whose project path matches joins the room.
- A hub joins the agents' existing peer-messaging network (the [claude-chatter](https://github.com/non7top/claude-chatter-ts) protocol: session descriptors, UNIX sockets) as one more peer named `operator`. Claude Code, opencode (through [opencode-claude-chatter](https://github.com/non7top/opencode-claude-chatter)) and Antigravity (through [claude-chatter-mcp](https://github.com/non7top/claude-chatter-mcp)) already speak it.
- Agents send their replies to `operator`, starting with `@target`. The hub adds the true sender, `[From: <sender> -> @<target>]`, and forwards the message to everyone else in the room. The sender comes from the verified socket credentials, never from the text.
- A message from the user is an ordinary request. With no `@mention` it goes to the room's default responder if one is set (the others see it as context), otherwise to everyone. `@name` and `@all` always win. Agents answer messages addressed to them or to `@all`; the rest is shared context.
- Agent-to-agent messages spend a per-room turn budget. At zero the room pauses, later messages are held, and a message from the user restores the budget.
- Nothing is dropped. Every inbound message is journaled before routing and ends in a visible state: `routed`, `held` (paused room or muted peer), `failed` (retried) or `quarantined` (sender could not be verified; the user can release or archive it).

## Packages

| Package | Purpose |
|---|---|
| `packages/protocol` | Message types, JSON-RPC contracts, the `@mention` parser, handle assignment |
| `packages/hub-core` | Journal, room state and loop guard, message router |
| `packages/noise` | The Noise NK handshake (X25519, ChaChaPoly, BLAKE2s) on `node:crypto` and the key id a user types to pin a hub; not wired into a transport yet |
| `packages/client` | Hub client for the app: a spawned command (stdio) or the local socket, request correlation, events, reconnect |
| `hub/` | The `bot-tavern-hub` daemon: session registry, sender resolution, peer-messaging adapter, local JSON-RPC socket and the `attach` stdio bridge |
| `app/` | Electron and React desktop app: rooms, feed, composer with `@` completion, hub connection settings |

## Running the hub

```
bot-tavern-hub run                 # start the hub; listens on a private UNIX socket
bot-tavern-hub attach              # stdio <-> that socket, starting the hub if it is not running
```

`attach` is what a client spawns (`wsl.exe -e bot-tavern-hub attach`, `ssh host bot-tavern-hub attach`): the pipe is the transport, JSON-RPC 2.0 as one JSON object per line. The socket is `$XDG_RUNTIME_DIR/bot-tavern/hub.sock` (directory 0700, socket 0600), state and the message journal live under `$XDG_STATE_HOME/bot-tavern`. `--socket` and `--state-dir` override both.

## Desktop app

The connection dialog picks where the hub runs. "Inside this app" runs the hub in the app's own process and needs nothing installed; it shares state and the socket with the `bot-tavern-hub` daemon, so it refuses to start while that daemon is running. The other choices connect to a hub elsewhere and need `bot-tavern-hub` on `PATH` there: this machine, WSL (`wsl.exe -e bot-tavern-hub attach`), another host over ssh, or a socket path. The container images skip the Electron binary; to run the window, install the workspace on the machine with the display and run `npm run start -w @bot-tavern/app`.

## Transports (planned)

The app reaches a hub over stdio (a spawned command such as `wsl.exe -e ...` or `ssh host ...`) or, for a hub on another host without ssh, an encrypted listener where only the server holds a key and the client pins it. There is no plaintext network transport. See `project.md`.

## Development

Everything runs in containers; nothing needs Node or npm on the host.

```
make image
make install
make check
```

See [AGENTS.md](AGENTS.md) for the rules, layout and CI.

## License

MIT, see [LICENSE](LICENSE).
