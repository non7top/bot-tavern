# Development Plan: bot-tavern (User + Claude + Antigravity)

A local desktop application for orchestrating AI agents (Claude Code and Antigravity) running inside WSL via group chat rooms grouped by working directory (`cwd`).

---

## 1. System Architecture

The project is structured as a TypeScript monorepo consisting of two standalone components and a shared protocol package:

```text
bot-tavern/
├── packages/
│   └── protocol/            # @bot-tavern/protocol: WS message contracts, envelopes, and @mention parser
├── hub/                     # @bot-tavern/hub: WSL routing daemon (built on claude-chatter-ts)
│   └── src/
│       ├── monitor.ts       # Scans ~/.claude/sessions by cwd and tracks idle statuses
│       ├── router.ts        # Room routing, broadcast delivery, and Loop Guard (auto_turns)
│       └── server.ts        # WebSocket server listening on 127.0.0.1:8765
└── app/                     # @bot-tavern/app: Windows Electron Desktop App (simpletavern stack)
    └── src/
        ├── main/            # WS client to 127.0.0.1:8765 + local node:sqlite storage
        ├── preload/         # Typed IPC bridge
        └── renderer/        # 3-way React chat UI, turn controls, and shortcut badges
```

### Core Interaction Model
* **Directory-Based Rooms:** All live agent sessions sharing the same `cwd` are automatically grouped into a single workspace room ("table").
* **Unified Broadcast Channel:** Every message (from `user`, `claude`, or `agy`) is broadcast to **all other** participants in the room with explicit addressing headers:
  `[From: <sender> -> @<target>] <content>`
* **Addressing is emphasis:** Agents see the entire feed. The target in the header only stresses who should answer (`-> @me`, `-> @all`, `-> @other`, `-> @user`); each agent decides for itself whether a message needs its input and stays quiet otherwise. A message with no `@mention` is for the whole room. A user message with none is an ordinary request that stresses the room's default responder if one is set.
* **Discussion Loop Guard:** Agent-to-agent exchanges (`claude <-> agy`) decrement the room's `auto_turns` counter. When it hits `0`, forwarding pauses until the user intervenes. Any message from `user` resets the counter.

---

## 2. Implementation Phases

### Phase 1: Shared Contracts (`packages/protocol`)
* [ ] Define core types: `Room`, `PeerInfo` (`claude` | `agy`), `ChatMessage`, `PeerStatus` (`idle` | `thinking` | `offline`).
* [ ] Define JSON-RPC protocol over WebSocket:
  * UI -> Hub commands: `list_rooms`, `send_message`, `set_auto_turns`, `resume_room`, `mute_peer`.
  * Hub -> UI events: `rooms_snapshot`, `message_created`, `peer_status_changed`, `room_paused`.
* [ ] Implement deterministic parser for the first `@mention` in a message:
  * Default for `user` without a tag: `target = "all"`.
  * Default for agents without a tag: `target = "user"` (prevents accidental infinite loops).

### Phase 2: WSL Routing Hub (`hub/`)
* [ ] Integrate `claude-chatter-ts` to communicate over local UNIX sockets and session descriptors in WSL.
* [ ] Implement `SessionMonitor`:
  * Periodically poll live sessions and group them by normalized `cwd` path.
  * Subscribe to agent turn completions (`notify_when_idle`) to update UI status indicators.
* [ ] Implement `RoomRouter`:
  * Broadcast messages to all active peers in the room (excluding the sender) formatted with `[From: X -> @Y]`.
  * Respect per-peer `is_muted` flags.
  * Manage `remaining_turns` per room: decrement on `agent -> agent`, reset on `user -> *`, halt forwarding and emit `room_paused` when `remaining_turns === 0`.
* [ ] Start WebSocket server on `127.0.0.1:8765` (accessible directly from Windows via WSL2 `localhost` forwarding).

### Phase 3: Desktop Client (`app/` on `simpletavern` stack)
* [ ] Scaffold `Electron + React + electron-vite + node:sqlite` (retaining Biome linting, Vitest, and daily automated DB backups).
* [ ] Design `node:sqlite` schema in the Main Process (`%APPDATA%/bot-tavern/tavern.sqlite`):
  * `rooms` (`id` = `cwd`, `title`, `max_auto_turns`, `remaining_turns`, `status`, `updated_at`).
  * `room_members` (`room_id`, `peer_name`, `role_prompt`, `is_muted`).
  * `messages` (`id`, `room_id`, `sender`, `target`, `content`, `is_consensus`, `created_at`).
* [ ] Implement `HubConnectionManager` in `src/main/`:
  * Connect to `ws://127.0.0.1:8765` with exponential backoff reconnection.
  * Auto-spawn the WSL background daemon (`wsl.exe ...`) on startup if port `8765` is unreachable.
  * Persist incoming WS events to SQLite and push state updates to Renderer via IPC.

### Phase 4: User Interface (`app/src/renderer/`)
* [ ] **Project Sidebar:** List of active/archived `cwd` rooms with live agent indicators (`claude`, `agy`) and status dots (`Idle` / `Thinking`).
* [ ] **Room Header:**
  * Remaining autonomous turns indicator (`Auto-turns: 4/6`) with **Stop / Pause** and **+6 turns** buttons.
  * Per-agent **Mute** toggles.
  * Role configuration modal (assigning each agent's area of responsibility within the project).
* [ ] **3-Way Chat Feed:**
  * Color-coded routing badges (`user -> @all`, `claude -> @agy`, `agy -> @user`).
  * Visual highlighting for messages directed at the user (`-> @user`) and consensus markers (`[CONSENSUS]`).
* [ ] **Composer & Shortcut Badges (`F1-F10`):**
  * Autocomplete for `@claude`, `@agy`, and `@all`.
  * Customizable template badges below the input box (e.g., `F1: @all Discuss until consensus, ask me questions`, `F2: @all Summarize the final plan for @user`).

### Phase 5: Agent System Instructions & E2E Testing
* [ ] Add group chat rules to `~/.claude/CLAUDE.md` and Antigravity's system prompt.
* [ ] Run an end-to-end test inside a shared WSL directory: assign a task -> observe autonomous agent debate -> verify loop cutoff or escalation back to `@user` with questions / consensus.

---

## 3. Agent System Prompt Template

```markdown
## Project Group Chat Rules
You are working in a shared project room with the user (`@user`) and a peer agent. Every participant sees all messages prefixed with `[From: <sender> -> @<target>]`.

1. **Inbound Filtering:** Reply ONLY if the message is addressed to you (`-> @<your_name>`) or everyone (`-> @all`). If a message is addressed to your peer (`-> @other`) or the user (`-> @user`), absorb it as context and DO NOT reply.
2. **Discussing Until Consensus:** When the user assigns a topic for discussion, exchange concise, constructive messages with your peer (`-> @<peer>`), validate assumptions, and align on a plan.
3. **Escalating to the User:** Once you reach an agreement, send a final summary tagged with `[CONSENSUS]` addressed to `-> @user`. If a blocking question arises that requires human input, immediately ask `-> @user` and wait for a response.
```
