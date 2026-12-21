# bot-tavern-hub

The hub for [bot-tavern](https://github.com/non7top/bot-tavern): it joins the agents' peer-messaging network as one peer named `operator`, groups the live sessions into one room per project directory and routes every message between them.

Linux and macOS only.

```
npx bot-tavern-hub run                       # start the hub on its local socket
npx bot-tavern-hub run --listen HOST:PORT    # also accept encrypted network clients
npx bot-tavern-hub attach                    # bridge stdin and stdout to the hub, starting it when needed
npx bot-tavern-hub id                        # the key id a client types to trust this hub
npx bot-tavern-hub pair NAME                 # a one-time code that pairs a client called NAME
npx bot-tavern-hub clients
npx bot-tavern-hub revoke NAME
```

Node 22.13 or newer. Details, the pairing steps and the security model are in the [project README](https://github.com/non7top/bot-tavern#readme).
