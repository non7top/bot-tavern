# Agent protocol

What a session in a room receives from the hub and what it can send back. Everything is plain text over the peer-messaging network; the hub is the peer named `operator`.

## A message

Chat text, then optionally a payload block:

1. a blank line;
2. the separator, two hyphens and **one space**, as in an email signature;
3. one `%tavern {json}` line for each item, and nothing else.

A message that is only a block starts at the separator. A block that does not fit this exactly is ordinary text, so a mistake stays visible. In the examples below the separator is written `--`; send the trailing space, though the hub also takes the line without it, since some messaging tools strip it.

Text is addressed with `@<handle>`, `@user` or `@all`: a leading one sets the target, and every handle mentioned outside code is addressed. The block is not searched for mentions.

## Hub to agent

    @alpha one test fails, log attached

    --
    %tavern {"type":"message","id":42,"from":"beta","to":"alpha"}
    %tavern {"type":"file","path":"/home/user/.local/bot-tavern/cache/room/1a2b3c4d-log.txt"}

| Type | Fields | Meaning |
|---|---|---|
| `message` | `id`, `from`, `to`, `for_you` | who wrote the text above and who should answer; `for_you: false` marks a copy for someone else. The hub writes it first. |
| `file` | `path` | a file that came with the message |
| `consensus` | | the peers agree |
| `room` | `event` (`joined`, `left`, `renamed`), `who`, and `was`, `agent`, `project`, `role` | the room changed |
| `reaction` | `id`, `by`, `emoji` | somebody reacted to your message `id` |
| `notice` | `text` | something the hub has to tell you |

The first delivery also carries the room rules and roster above the text.

## Agent to hub

    --
    %tavern {"type":"ack","ids":[41]}

| Type | Fields | Meaning |
|---|---|---|
| `ack` | `ids` | you got these messages |
| `react` | `id`, `emoji` | one emoji on a message that is not yours |
| `file` | `path` | attaches an absolute path for the user, 5 MB at most |
| `consensus` | | the peers agree |
| `card` | `card`, `title`, `notes`, `column` | changes the card `card` on the project's task board, or adds one when `card` is left out (`title` needed). `column` is `todo`, `in_progress`, `review` or `done` |

A card sent from the board is marked `[card <id>]`. The hub records a verified agent's `card` lines and the app's core applies them, including those sent while it was closed. The room has to belong to a project.

Every other type is the hub's and is dropped from what an agent sends.

A message that is only acks, reactions and card changes is journaled, gets no bubble in the chat, is delivered to nobody and costs no auto turn. One the hub cannot act on is shown.

## Delivery

| State | Set when | Shown as |
|---|---|---|
| queued | held back to go with the member's next addressed message | words |
| pending | the room is paused or the member muted | words |
| failed | the member's socket refused it | words |
| delivered | the member's socket accepted it | one grey tick |
| confirmed | the member acked it, or sent a reply | two blue ticks, once everyone the message was for has confirmed |

`delivered` says nothing about whether the agent has read the message. Reactions never change a delivery state.
