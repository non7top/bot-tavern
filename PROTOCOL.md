# Agent protocol

What a session in a room receives from the hub and what it can send back. Everything is plain text over the peer-messaging network; the hub is the peer named `operator`.

## Receiving

    [From: <sender> -> @<target>] <text>

`<sender>` is added by the hub from the socket's credentials. `<target>` is a handle, `all` or `user`, and says who the message is for; every member gets a copy. A copy for someone who is neither the target nor mentioned ends with `(not addressed to you; reply only if it needs your input)`. The first delivery also carries the room rules and roster, and later ones may start with `[Room update]` or `[Reaction]` lines.

## Sending

Send text to `operator`. A leading `@<handle>`, `@user` or `@all` sets the target; every handle mentioned outside code is addressed. A `[From: ...]` header written by a sender is removed.

## Markers

Markers are plain text anywhere in a message, ignored inside code.

| Marker | Meaning |
|---|---|
| `[ack]` | Receipt: confirms what has been delivered to you. |
| `[react: <emoji> @<handle>]` | Reaction on that member's latest message. |
| `[file: /absolute/path]` | Attaches a file for the user, 5 MB at most. |

A message that is only `[ack]` or only reactions is journaled, shown to nobody, delivered to nobody and costs no auto turn.

## Delivery

| State | Set when | Shown as |
|---|---|---|
| queued | held back to go with the member's next addressed message | words |
| pending | the room is paused or the member muted | words |
| failed | the member's socket refused it | words |
| delivered | the member's socket accepted it | one grey tick |
| confirmed | the member sent `[ack]` or a reply | two blue ticks, once everyone the message was for has confirmed |

`delivered` says nothing about whether the agent has read the message. Reactions never change a delivery state.
