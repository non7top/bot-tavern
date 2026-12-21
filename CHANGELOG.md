# Changelog

## [0.5.1](https://github.com/non7top/bot-tavern/compare/v0.5.0...v0.5.1) (2026-12-21)


### Bug Fixes

* **hub:** print the hub's own log lines with a date and pid like the library's, and log the version at start ([5e0e798](https://github.com/non7top/bot-tavern/commit/5e0e798505f7cfcd41ab083aceb8c2be4d3b6601))
* **hub:** print the hub's own log lines with a date and pid like the library's, and log the version at start ([28bde6a](https://github.com/non7top/bot-tavern/commit/28bde6ac892928f51322818a76ea4c5b594263ae))

## [0.5.0](https://github.com/non7top/bot-tavern/compare/v0.4.0...v0.5.0) (2026-12-21)


### Features

* **app:** show the app and hub version with the build commit in the window and add a hub version command ([093166a](https://github.com/non7top/bot-tavern/commit/093166a22c8b1ef434a866ab5ded098486c52740))
* **app:** show the app and hub version with the build commit in the window and add a hub version command ([6336584](https://github.com/non7top/bot-tavern/commit/633658472489184200fed663e0aedf3ee23fbea6))

## [0.4.0](https://github.com/non7top/bot-tavern/compare/v0.3.0...v0.4.0) (2026-12-21)


### Features

* **app:** build a Windows installer and portable exe with electron-builder under Wine ([2526a81](https://github.com/non7top/bot-tavern/commit/2526a81b09cb3f1a8779850412a7abd759cb13ff))
* **app:** start on Windows by loading the in-app hub lazily, defaulting to WSL and launching the hub with npx ([2ed7047](https://github.com/non7top/bot-tavern/commit/2ed70471fcd89677a93f6c141333a29f3cd4751f))
* **hub:** give each agent a default role from its descriptor label and tell every agent who is in the room ([0a41e62](https://github.com/non7top/bot-tavern/commit/0a41e62288e828d6a78b6bf8a74040e1e2e7b3d7))
* **hub:** give each agent a default role from its descriptor label and tell every agent who is in the room ([2e1ef65](https://github.com/non7top/bot-tavern/commit/2e1ef6591e1fee3b61d7e03c377ece7d35db4255))
* **hub:** pack the hub as a single-file npm tarball that npx can run ([7230868](https://github.com/non7top/bot-tavern/commit/7230868718e109ca4d19277121e67592e6773f0d))
* **hub:** tell agents about a join or leave with their next message instead of waking them ([023858a](https://github.com/non7top/bot-tavern/commit/023858ad1693702a6df4d163140d5576826685b9))
* **hub:** tell agents about a join or leave with their next message instead of waking them ([e9e366b](https://github.com/non7top/bot-tavern/commit/e9e366b03f2114328a9182b7aa6f5fbd034fe444))
* **release:** ship the hub for npx and a Windows installer with each release ([291935a](https://github.com/non7top/bot-tavern/commit/291935a5f23d7911c6a069c3353f20c105f9e904))
* **router:** a mention only stresses who should answer; untagged messages are for the whole room ([570eb00](https://github.com/non7top/bot-tavern/commit/570eb00745b551fd48250d4584a62925119d9e06))
* **router:** treat a message with no mention as one for the whole room, so every agent message counts a turn ([715cc56](https://github.com/non7top/bot-tavern/commit/715cc56e9f5c99b096901cebc414f202133e0b85))


### Bug Fixes

* **app:** let wine run in the Windows build container on the GitHub runner by relaxing seccomp for that one service ([9adea9b](https://github.com/non7top/bot-tavern/commit/9adea9b470fb748d0aef28bac9d7b82322e06f43))
* **hub:** end attach quietly when the reader of its output goes away ([3866111](https://github.com/non7top/bot-tavern/commit/3866111926f4228d4b8e339eac10ed61382fcd7c))


### Dependencies

* **hub:** bump claude-chatter to 0.6.1 for the agent label in session descriptors ([47357d2](https://github.com/non7top/bot-tavern/commit/47357d2e453792fbf1c56252c22958bb180babc9))

## [0.3.0](https://github.com/non7top/bot-tavern/compare/v0.2.0...v0.3.0) (2026-12-21)


### Features

* **client:** add the noise endpoint and pairWithHub for the network transport ([9572382](https://github.com/non7top/bot-tavern/commit/95723820db8ed64a9ed422b326f9b8fa833442e4))
* **hub:** add the encrypted listener and the id, pair, clients and revoke commands ([ad524f7](https://github.com/non7top/bot-tavern/commit/ad524f713bfccb1ef5def3c4d1cde8bbdfecd04b))
* **hub:** listen on an encrypted network port, with pairing commands and a noise client endpoint ([768d166](https://github.com/non7top/bot-tavern/commit/768d16679407814e283804c1f7b2fabb64f4e8a5))
* **secure:** add the Noise NK channel and key id pairing for the network transport ([86396bd](https://github.com/non7top/bot-tavern/commit/86396bd16c0e8e201cb8dc747eb439b3127084b9))
* **secure:** add the Noise NK channel and key id pairing for the network transport ([f9b1cd1](https://github.com/non7top/bot-tavern/commit/f9b1cd1374bf58689b98b0d2d18a53f9a733a0ac))
* **secure:** pair clients with a one-time code and authenticate every channel ([ee29f5f](https://github.com/non7top/bot-tavern/commit/ee29f5f666c8b2ebe8566a92b7af5800881f3dbb))
* **secure:** pair clients with a one-time code and authenticate every channel ([ef9895b](https://github.com/non7top/bot-tavern/commit/ef9895bcc840ecae3e6bcd2f1d1f852c90444806))

## [0.2.0](https://github.com/non7top/bot-tavern/compare/v0.1.0...v0.2.0) (2026-12-20)


### Features

* **app:** add the desktop app with room list, feed, composer and hub connection settings ([cbcb79d](https://github.com/non7top/bot-tavern/commit/cbcb79d8cbde0c19f13b74705e74afcd7311c6ab))
* **app:** add the desktop app with room list, feed, composer and hub connection settings ([c1d9b82](https://github.com/non7top/bot-tavern/commit/c1d9b82996a6f250b1e26a5b7220eee831bd1d47))
* **app:** run the hub inside the app as a direct connection mode ([d018317](https://github.com/non7top/bot-tavern/commit/d018317b8d662d14801a1a92f945b7b91e795868))
* **app:** run the hub inside the app as a direct connection mode ([1d8687b](https://github.com/non7top/bot-tavern/commit/1d8687bc1d07f1b4eeab8f7491b67bdc02e12839))
* **client:** add the hub client with stdio and socket endpoints and reconnect ([82630b0](https://github.com/non7top/bot-tavern/commit/82630b08b2203d82793b35e2cd450e0f02d958ac))
* **client:** add the hub client with stdio and socket endpoints and reconnect ([6569dab](https://github.com/non7top/bot-tavern/commit/6569dab842103a99285e5ba78e0af334c08e9430))
* **hub:** add the bot-tavern-hub command with run and attach ([48a4fb3](https://github.com/non7top/bot-tavern/commit/48a4fb31874dd6400bf3537e2b88bc989302af2c))
* **hub:** add the daemon core and a default responder for untagged user messages ([1568bc2](https://github.com/non7top/bot-tavern/commit/1568bc200adeeb406a747ff1822d44e5be84d67a))
* **hub:** add the local JSON-RPC socket, the attach bridge and the bot-tavern-hub command ([75c69d0](https://github.com/non7top/bot-tavern/commit/75c69d022c7e37786defc9004c1f051c46a18cf9))
* **hub:** add the session registry, sender resolution and peer-messaging daemon core ([3b6df84](https://github.com/non7top/bot-tavern/commit/3b6df840de8eb572491cae24952229b2d9902946))
* **hub:** refuse a client that speaks another protocol version ([557bac9](https://github.com/non7top/bot-tavern/commit/557bac9fd408503bdc27740c847dd5b790b4fa0a))
* **hub:** serve JSON-RPC on a private local socket ([f3c579b](https://github.com/non7top/bot-tavern/commit/f3c579b8917d6ceaf84eb5066e0aee30945aa164))
* **protocol:** add the default responder and a room argument for resolving messages ([ba41a8a](https://github.com/non7top/bot-tavern/commit/ba41a8a04d88fa60c8a63172d1edffbfc09b1f60))
* **protocol:** list the commands and events at runtime ([53b830e](https://github.com/non7top/bot-tavern/commit/53b830eb75fa15bc143a3305df3b5954d5457e1e))
* **router:** route untagged user messages to a default responder ([a4e9aa0](https://github.com/non7top/bot-tavern/commit/a4e9aa0a019a414786344957d242d98aab267612))


### Bug Fixes

* **app:** order the completion list styles so the active item wins by order too ([392d05d](https://github.com/non7top/bot-tavern/commit/392d05d2cb0ffc9ccbb9b212d2bca16c6273ab6c))

## 0.1.0 (2026-12-19)


### Features

* **hub-core:** add the journal, room state and message router ([6096e52](https://github.com/non7top/bot-tavern/commit/6096e52413c2268b0f69d54a8476300a18302ad2))
* **hub-core:** add the protocol package, message journal and router ([26db8af](https://github.com/non7top/bot-tavern/commit/26db8af8756242bc1ffcaabb8a7b1212c21d541b))
* **protocol:** add message types, RPC contracts, mention parser and handles ([1f38702](https://github.com/non7top/bot-tavern/commit/1f38702a9b0360049b408761959929c1f908d607))
* **protocol:** add the received message state ([8399349](https://github.com/non7top/bot-tavern/commit/8399349ae4b21fd21f41cb1d7925d5bbc6232f8c))


### Bug Fixes

* **release:** start versioning at 0.1.0 instead of 1.0.0 ([2a3aed9](https://github.com/non7top/bot-tavern/commit/2a3aed9f1bc555efe121e8cdfddfe0d139524a42))
* **release:** start versioning at 0.1.0 instead of 1.0.0 ([859dee2](https://github.com/non7top/bot-tavern/commit/859dee212d585ec74ee6da8a52fac4c88eafe008))
