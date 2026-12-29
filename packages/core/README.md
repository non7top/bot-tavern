# bot-tavern-core

Platform-neutral core server for [bot-tavern](https://github.com/non7top/bot-tavern): manages projects, revisioned plugin data, host runner targets, and downstream chat integrations over stdio, local sockets/pipes, or Noise NK encrypted TCP.

```
npx bot-tavern-core stdio [--chat-socket PATH]  # bridge JSON-RPC on stdin/stdout (attaches to running Core if active)
npx bot-tavern-core run [--listen HOST:PORT]    # start Core on its local socket or pipe (plus encrypted TCP)
npx bot-tavern-core id                          # print the key id a client types to trust Core
npx bot-tavern-core allow KEYID [NAME]          # allow a client key on the running Core
npx bot-tavern-core clients
npx bot-tavern-core revoke KEYID
```

`--allow-spawn` lets local clients start, watch and stop agents (`claude`, `opencode`, `agy`) in registered, non-archived project directories, each in a detached `tmux` session named `bt_<preset>_<id>` (attach with `tmux attach -t NAME`), optionally in a new git worktree under `<project>.worktrees/`. `--allow-network-spawn` extends this to clients on the network port. Agents run as your user and can reach the local socket, so with `--allow-spawn` an agent can start further agents.

Node 22.13 or newer. Pass `--no-chat` to run Core without connecting to a chat daemon. Details are in the [project README](https://github.com/non7top/bot-tavern#readme).
