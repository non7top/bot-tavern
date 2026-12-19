# Security policy

## Supported versions

Only the latest release receives security fixes. This project is pre-1.0, so a fix ships as a new patch or minor release, not as a backport.

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Please do not open a public issue or pull request for it.

Include the version, the steps to reproduce, and what an attacker gains. You can expect an acknowledgement within a few days. Once a fix is released, the advisory is published and you are credited unless you ask otherwise.

## Scope

The hub reads session descriptors and per-session auth keys under `~/.claude/sessions`, talks to agent sessions over UNIX domain sockets, and keeps a message journal. Reports about sender verification and spoofing, forged routing headers, loop-guard bypass, message loss, journal handling, and the app-to-hub transports (stdio bridge, local socket, encrypted network listener) are in scope.
