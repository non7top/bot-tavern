import { useState } from "react";
import type { EndpointSetting, PairInput, Settings } from "../shared/settings.js";

interface Props {
  initial: Settings;
  problem: string | null;
  onSave(settings: Settings): Promise<void>;
  onPair(input: PairInput): Promise<void>;
  onClose(): void;
}

export function SettingsDialog({ initial, problem, onSave, onPair, onClose }: Props) {
  const network = initial.endpoint.kind === "network" ? initial.endpoint : null;
  const [kind, setKind] = useState<EndpointSetting["kind"]>(initial.endpoint.kind);
  const [distro, setDistro] = useState(initial.endpoint.kind === "wsl" ? (initial.endpoint.distro ?? "") : "");
  const [wslUser, setWslUser] = useState(initial.endpoint.kind === "wsl" ? (initial.endpoint.user ?? "") : "");
  const [host, setHost] = useState(initial.endpoint.kind === "ssh" ? initial.endpoint.host : "");
  const [socket, setSocket] = useState(initial.endpoint.kind === "socket" ? initial.endpoint.path : "");
  const [netHost, setNetHost] = useState(network?.host ?? "");
  const [netPort, setNetPort] = useState(network ? String(network.port) : "");
  const [client, setClient] = useState(network?.client ?? "bot-tavern-app");
  const [keyId, setKeyId] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const build = (): EndpointSetting => {
    switch (kind) {
      case "wsl":
        return { kind, ...(distro ? { distro } : {}), ...(wslUser ? { user: wslUser } : {}) };
      case "ssh":
        return { kind, host };
      case "socket":
        return { kind, path: socket };
      case "network":
        return { kind, host: netHost, port: Number(netPort), client };
      case "direct":
        return { kind: "direct" };
      default:
        return { kind: "local" };
    }
  };

  const save = () => {
    // A key id and a code mean a new pairing; without them the saved one for this address is used.
    if (kind === "network" && (keyId || code)) {
      return onPair({ host: netHost, port: Number(netPort), keyId, client, code });
    }
    return onSave({ endpoint: build() });
  };

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-label="Hub connection">
        <h2>Hub connection</h2>
        {problem && <p className="problem">Saved settings were ignored: {problem}</p>}
        <label>
          Where the hub runs
          <select value={kind} onChange={(event) => setKind(event.target.value as EndpointSetting["kind"])}>
            <option value="direct">Inside this app</option>
            <option value="local">A hub on this machine</option>
            <option value="wsl">WSL (wsl.exe)</option>
            <option value="ssh">Another host over ssh</option>
            <option value="network">Another machine, encrypted port</option>
            <option value="socket">A local socket path</option>
          </select>
        </label>
        {kind === "wsl" && (
          <>
            <label>
              Distribution (empty: the default one)
              <input value={distro} onChange={(event) => setDistro(event.target.value)} />
            </label>
            <label>
              User (empty: that distribution's default user)
              <input value={wslUser} onChange={(event) => setWslUser(event.target.value)} />
            </label>
          </>
        )}
        {kind === "ssh" && (
          <label>
            Host
            <input value={host} onChange={(event) => setHost(event.target.value)} />
          </label>
        )}
        {kind === "socket" && (
          <label>
            Socket path
            <input value={socket} onChange={(event) => setSocket(event.target.value)} />
          </label>
        )}
        {kind === "network" && (
          <>
            <label>
              Host
              <input value={netHost} onChange={(event) => setNetHost(event.target.value)} />
            </label>
            <label>
              Port
              <input value={netPort} inputMode="numeric" onChange={(event) => setNetPort(event.target.value)} />
            </label>
            <label>
              This app's name on the hub
              <input value={client} onChange={(event) => setClient(event.target.value)} />
            </label>
            <label>
              Hub key id (to pair)
              <input value={keyId} placeholder="from bot-tavern-hub id" onChange={(event) => setKeyId(event.target.value)} />
            </label>
            <label>
              Pairing code (to pair)
              <input value={code} placeholder="from bot-tavern-hub pair NAME" onChange={(event) => setCode(event.target.value)} />
            </label>
          </>
        )}
        {kind === "network" ? (
          <p className="hint">
            The hub must run with --listen. Pairing checks the key id before the code is sent, then keeps a token in this system's keystore;
            leave the key id and code empty to reconnect with the saved pairing.
          </p>
        ) : (
          <p className="hint">The hub is started on that machine when it is not running. Nothing is sent unencrypted over a network: stdio runs through the spawned command or ssh.</p>
        )}
        {error && <p className="problem">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={() => save().then(onClose, (reason: Error) => setError(reason.message))}>
            {kind === "network" && (keyId || code) ? "Pair and connect" : "Save and connect"}
          </button>
        </div>
      </div>
    </div>
  );
}
