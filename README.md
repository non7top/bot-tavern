# bot-tavern

Group chat rooms for AI coding agents that share a working directory. Agents see each other's messages, answer only when addressed, and a loop guard stops runaway agent-to-agent talk. Status: early; the protocol and hub core exist, the hub daemon and the desktop app are planned.

## How it works

- One room per project directory. Every live agent session whose project path matches joins the room.
- A hub joins the agents' existing peer-messaging network (the [claude-chatter](https://github.com/non7top/claude-chatter-ts) protocol: session descriptors, UNIX sockets) as one more peer named `operator`. Claude Code, opencode (through [opencode-claude-chatter](https://github.com/non7top/opencode-claude-chatter)) and Antigravity (through [claude-chatter-mcp](https://github.com/non7top/claude-chatter-mcp)) already speak it.
- Agents send their replies to `operator`, starting with `@target`. The hub adds the true sender, `[From: <sender> -> @<target>]`, and forwards the message to everyone else in the room. The sender comes from the verified socket credentials, never from the text.
- Every message reaches every other participant. An `@mention` only stresses who should answer; with none, the message is for the whole room. A message from the user with no `@mention` stresses the room's default responder if one is set. Each agent decides for itself whether a message needs its input; one not addressed to it is marked as such.
- Roles: each session gets a role from the `agent` label in its descriptor (built in: `claude` for technical work, `opencode` for security work, `agy` for prose and peer review), and a role set for one session wins. The first message to each agent lists the room members with their roles, so it can tell whether a question is its to answer; a later join or leave is added as a "Room update" line to that agent's next message, without sending anything on its own. Defaults live in `roles.json` in the hub's state directory and are edited with the `set_agent_role` command. Native Claude Code writes no label and the kind `interactive`, so an interactive session without a label counts as `claude`. Bridges report the label they set; one without a label is `unknown` and gets no default role. The Antigravity bridge sets none, so start it with `CHATTER_AGENT=agy` or give its session a role by hand.
- Agent-to-agent messages spend a per-room turn budget. At zero the room pauses, later messages are held, and a message from the user restores the budget.
- Nothing is dropped. Every inbound message is journaled before routing and ends in a visible state: `routed`, `held` (paused room or muted peer), `failed` (retried) or `quarantined` (sender could not be verified; the user can release or archive it).

## Packages

| Package | Purpose |
|---|---|
| `packages/protocol` | Message types, JSON-RPC contracts, the `@mention` parser, handle assignment |
| `packages/hub-core` | Journal, room state and loop guard, message router |
| `packages/secure` | Encrypted network transport: Noise NK channel over TCP, hub key id pairing, client pairing codes and tokens |
| `packages/client` | Hub client for the app: a spawned command (stdio), the local socket or the encrypted network port, request correlation, events, reconnect |
| `hub/` | The `bot-tavern-hub` daemon: session registry, sender resolution, peer-messaging adapter, local JSON-RPC socket, the `attach` stdio bridge and the optional encrypted listener |
| `app/` | Electron and React desktop app: rooms, feed, composer with `@` completion, hub connection settings |

## Running the hub

The hub runs on Linux and macOS with Node 22.13 or newer, straight from npm; every release also attaches the same tarball.

```
npx bot-tavern-hub run                 # start the hub; listens on a private UNIX socket
npx bot-tavern-hub attach              # stdio <-> that socket, starting the hub if it is not running
npx bot-tavern-hub version             # the hub's version and the commit it was built from
```

The rest of this README writes `bot-tavern-hub` for `npx bot-tavern-hub`. `attach` is what a client spawns (`wsl.exe -e npx --yes bot-tavern-hub attach`, `ssh host npx --yes bot-tavern-hub attach`): the pipe is the transport, JSON-RPC 2.0 as one JSON object per line. The socket is `$XDG_RUNTIME_DIR/bot-tavern/hub.sock` (directory 0700, socket 0600), state and the message journal live under `$XDG_STATE_HOME/bot-tavern`. `--socket` and `--state-dir` override both.

## Desktop app

The window title and the bottom of the room list show the app's version and the commit it was built from, and the version of the hub it is connected to. A build made with uncommitted changes carries `-dirty`. The connection dialog picks where the hub runs. "Inside this app" runs the hub in the app's own process and needs nothing installed; it shares state and the socket with the `bot-tavern-hub` daemon, so it refuses to start while that daemon is running. The other choices connect to a hub elsewhere, started there with `npx --yes bot-tavern-hub attach`, so they need Node 22.13 or newer on the machine: this machine, WSL, another host over ssh, or a socket path. A hub on another machine without ssh is reached over its encrypted port (see below). The app logs each connection attempt, every state change and the last lines the hub process wrote to stderr to `logs/app.log` in its data folder (Electron's `userData`, under `%APPDATA%` on Windows); the last lines also show next to "disconnected" in the room list. The container images skip the Electron binary; to run the window, install the workspace on the machine with the display and run `npm run start -w @bot-tavern/app`.

On Windows, download `bot-tavern-<version>-setup.exe` (installer) or `bot-tavern-<version>-portable.exe` from the release. They are not code-signed, so SmartScreen warns; check a download with `gh attestation verify <file> --repo non7top/bot-tavern`. The hub does not run on Windows, so the app starts pointed at WSL and runs the hub there; The app starts the hub with `wsl.exe -e bash -lc "exec npx --yes bot-tavern-hub attach"`, a login shell, so Node set up in `~/.profile` (or in `~/.bashrc` when `~/.profile` sources it) is found; startup files that print to stdout would corrupt the hub's stream.

## Transports

A client reaches a hub over stdio (a spawned command such as `wsl.exe -e ...` or `ssh host ...`) or, for a hub on another host without ssh, an encrypted TCP port. There is no plaintext network transport. The network port uses a Noise NK handshake: only the hub holds a key, and the client pins it.

```
bot-tavern-hub run --listen 192.0.2.10:7777   # also listen on that address, encrypted; there is no default address
bot-tavern-hub id                             # the hub key id, for example XXXX-XXXX-XXXX
bot-tavern-hub pair laptop                    # a one-time code for a new client called laptop
bot-tavern-hub clients                        # who is paired
bot-tavern-hub revoke laptop                  # unpair and disconnect
```

Pairing has two steps. The client is given the hub's address and the key id, which the user types in; it fetches the hub's public key and keeps it only if the key hashes to that id, so a man in the middle is refused before anything secret is sent. It then sends the code from `pair` inside the encrypted channel and receives a token, which it presents on every later connection. A code works once, expires after 5 minutes and dies after 3 wrong tries. `pair`, `clients` and `revoke` run over the hub's local socket and are not offered on the network port. The hub keeps its key in `hub.key` and the paired clients (token hashes only) in `clients.json`, both mode 0600 under the state directory. A hub started by `attach` listens on the local socket only.

The desktop app's connection dialog offers it as "Another machine, encrypted port": give the host, the port, a name for the app, the key id from `bot-tavern-hub id` and a code from `bot-tavern-hub pair NAME`, and it pairs and connects. The hub key and the token are kept in `pairings.json` in the app's data folder, the token encrypted with the system keystore (Electron `safeStorage`). Reconnecting needs no code: leave the key id and code empty. If the system has no real keystore, the app refuses to pair rather than keep the token as plain text.

## Development

Everything runs in containers; nothing needs Node or npm on the host.

```
make image
make install
make check
make pack-hub VERSION=0.0.0-dev    # the npx tarball, in pack/
make smoke-hub VERSION=0.0.0-dev   # run it through npx in a clean container
make image-win                     # once, then:
make pack-app VERSION=0.0.0-dev    # the Windows installer and portable exe, in app/release/
```

See [AGENTS.md](AGENTS.md) for the rules, layout and CI.

## License

MIT, see [LICENSE](LICENSE).
