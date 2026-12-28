import { useEffect, useState } from "react";
import type { AppKey, EndpointSetting, Settings, TrustInput } from "../shared/settings.js";

interface Props {
  initial: Settings;
  problem: string | null;
  onSave(settings: Settings): Promise<void>;
  onTrust(input: TrustInput): Promise<void>;
  onClose(): void;
}

export function SettingsDialog({ initial, problem, onSave, onTrust, onClose }: Props) {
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
  const [appKey, setAppKey] = useState<AppKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allowSpawn, setAllowSpawn] = useState(initial.allowSpawn ?? false);

  useEffect(() => {
    if (kind === "network" && !appKey) {
      void window.tavern.getAppKey().then(setAppKey);
    }
  }, [kind, appKey]);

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
    // A typed hub key id means trusting a hub; without it the key already trusted for this address is used.
    if (kind === "network" && keyId) {
      return onTrust({ host: netHost, port: Number(netPort), keyId, client });
    }
    return onSave({ endpoint: build(), ...(allowSpawn ? { allowSpawn } : {}) });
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
              This app's name, shown on the hub
              <input value={client} onChange={(event) => setClient(event.target.value)} />
            </label>
            <label>
              Hub key id (to trust the hub)
              <input value={keyId} placeholder="from the hub's log or bot-tavern-hub id" onChange={(event) => setKeyId(event.target.value)} />
            </label>
            <label>
              This app's key id
              <input readOnly value={appKey?.id ?? ""} placeholder={appKey?.problem ?? "..."} onFocus={(event) => event.target.select()} />
            </label>
            {appKey?.id && (
              <p className="hint">
                On the hub, run: <code>bot-tavern-hub allow {appKey.id}</code>
              </p>
            )}
            {appKey?.problem && <p className="problem">{appKey.problem}</p>}
          </>
        )}
        {kind === "network" ? (
          <p className="hint">
            The hub must run with --listen. The hub key id is checked before anything is sent; leave it empty to reconnect to a hub already trusted at this
            address. The hub lets this app in only after it is told this app's key id, and it also writes that id to its log when the app connects.
            The app keeps retrying, so it connects by itself once the hub has allowed it.
          </p>
        ) : (
          <p className="hint">The hub is started on that machine when it is not running. Nothing is sent unencrypted over a network: stdio runs through the spawned command or ssh.</p>
        )}
        {kind !== "network" && (
          <label className="check">
            <input type="checkbox" checked={allowSpawn} onChange={(event) => setAllowSpawn(event.target.checked)} />
            Let this app start agents (tmux) where the hub runs
          </label>
        )}
        {error && <p className="problem">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={() => save().then(onClose, (reason: Error) => setError(reason.message))}>
            {kind === "network" && keyId ? "Trust hub and connect" : "Save and connect"}
          </button>
        </div>
      </div>
    </div>
  );
}
