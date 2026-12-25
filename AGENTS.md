# bot-tavern

Group chat rooms for AI coding agents (Claude Code, opencode, Antigravity) that share a working directory. A hub joins the agents' existing peer-messaging network as one more peer named `operator`, groups live sessions into one room per project directory, and fans every message out to the other participants. A desktop app (Electron, React) is the human's window into the rooms. The README is for users; process for contributors and agents lives here. The development plan the code follows is `project.md`.

## Rules for the code

- Never drop a message. The hub journals every inbound message before it makes any routing decision. An outlier ends in a visible state (`held`, `failed`, `quarantined`), never in the bin; archiving is a state change and nothing is deleted.
- The sender of a message comes from the verified socket credentials matched to a live session, never from text in the message. A leading `[From: ...]` header written by an agent is stripped from the routed copy; the raw text stays in the journal.
- Agents talk to each other only through the hub (`operator`). Direct peer-to-peer messages are a convention violation, not a supported path.
- An agent's label is the `agent` field its descriptor carries (`claude-chatter` 0.6.1 and later), taken as written; `unknown` when absent. Never guess one from a session name or a process.
- Nothing crosses a network unencrypted. The only unencrypted transport is stdio (a spawned process, `ssh`, `wsl.exe`).
- No private data in this public repo: no real session names, hostnames, paths, IPs, descriptor dumps or tokens in code, tests, fixtures, docs or commit messages. Use placeholders.
- Comments are rare: why, not what, one line.

## Layout

| What | Where |
|---|---|
| Message types, JSON-RPC contracts, `@mention` parser, handle assignment | `packages/protocol` |
| Journal, room state and loop guard, message router (no transport) | `packages/hub-core` |
| Hub client: stdio, local-socket or `noise` network endpoint, hub key pinning helper, requests, events, reconnect | `packages/client` |
| Session registry, sender resolution, peer-messaging adapter, daemon, local JSON-RPC socket, `attach` stdio bridge, encrypted listener (`--listen`) with allow-list commands that exist on the local socket only, `bot-tavern-hub` command | `hub/` |
| Desktop app: main-process core (settings, hub service) has no Electron imports and is unit-tested; renderer state is a pure reducer | `app/` |
| Encrypted network transport: Noise NK channel over TCP (hub key id pinning, client keys and challenge login, framing, hub key file, listener). The handshake itself is the `noise-nk` npm package, a separate repo | `packages/secure` |
| Optional app features behind the Plugins dialog; `asg/run.ts` runs agent-session-grep and has no Electron imports | `app/src/plugins/` |
| Release packaging: bundles the hub into the npm tarball, and the script that smoke tests it through `npx` | `scripts/` |
| What agents send and receive through the hub; keep it in step with the rules in `hub/src/prelude.ts` | `PROTOCOL.md` |
| Development plan | `project.md` |

`dist/` is generated and git-ignored.

## Build, test, lint

Everything runs in a throwaway non-root container; nothing needs Node or npm on the host. Docker objects carry `local.repo`, `local.purpose` and `local.lifecycle` labels.

```
make image      # build the dev image
make install    # npm ci into the node_modules volume
make lock       # npm install, after changing a package.json
make lint       # biome
make typecheck  # tsc in every workspace
make test       # vitest in every workspace
make check      # all three
make pack-hub VERSION=x.y.z    # the single-file hub tarball for npx, in pack/
make smoke-hub VERSION=x.y.z   # that tarball through npx in a clean container
make image-win                 # the Wine image the Windows build needs (about 3.6 GB)
make pack-app VERSION=x.y.z    # Windows installer and portable exe, in app/release/
```

Pass `RUN_FLAGS=-T` when there is no terminal. Workspaces build in order (protocol first); `make test` and `make typecheck` do that themselves.

## Commits, PRs, CI

- Conventional Commits; the scope names the area (`fix(router):`), never the product. Dependabot uses `deps`.
- Merge commits only, and a PR is required on `master`. release-please reads every commit that lands, so each one must conform; CI checks the PR title and every commit.
- Workflows in `.github/workflows`: `build` (lint, typecheck, test, plus the same pack and smoke steps a release runs), `release` (artifacts, see below), `pre-commit` (config plus PR title), `lint` (shared actionlint), `conventional-commits`, `release-please`, `release-please-preview` (forecast and `RELEASE` label).
- Repo settings are declarative in `.github/repo-config.json`; `gh repo-config push --dry-run` printing "No changes" is the drift check.
- Test a workflow with `act` on a throwaway copy of the repo, never with `--bind` on the working tree: the checkout step can delete the tree.

## Releasing

release-please opens a release PR from the commits; merging it tags `vX.Y.Z` and updates the version in the root `package.json` and the manifest (do not edit those by hand). `release.yml` then runs from the `release-please` workflow (or by hand with a tag): it packs the hub as the npm package `bot-tavern-hub`, smoke tests it through `npx`, builds the Windows installer and portable exe, attests and cosign-signs every file, uploads them to the GitHub release, and publishes the tarball to npm with trusted publishing. The upload comes before the npm step, so a refused npm publish leaves the release files in place. The hub is Linux and macOS only (`so-peercred`), which is why the Windows app reaches it through WSL, ssh or the network port. The first npm version is published by hand, then npmjs.com is told to trust this repo's `release.yml` and the `npm` environment.
