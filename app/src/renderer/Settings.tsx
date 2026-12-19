import { useState } from "react";
import type { EndpointSetting, Settings } from "../shared/settings.js";

interface Props {
  initial: Settings;
  problem: string | null;
  onSave(settings: Settings): Promise<void>;
  onClose(): void;
}

export function SettingsDialog({ initial, problem, onSave, onClose }: Props) {
  const [kind, setKind] = useState<EndpointSetting["kind"]>(initial.endpoint.kind);
  const [distro, setDistro] = useState(initial.endpoint.kind === "wsl" ? (initial.endpoint.distro ?? "") : "");
  const [host, setHost] = useState(initial.endpoint.kind === "ssh" ? initial.endpoint.host : "");
  const [socket, setSocket] = useState(initial.endpoint.kind === "socket" ? initial.endpoint.path : "");
  const [error, setError] = useState<string | null>(null);

  const build = (): EndpointSetting => {
    switch (kind) {
      case "wsl":
        return distro ? { kind, distro } : { kind };
      case "ssh":
        return { kind, host };
      case "socket":
        return { kind, path: socket };
      case "direct":
        return { kind: "direct" };
      default:
        return { kind: "local" };
    }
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
            <option value="socket">A local socket path</option>
          </select>
        </label>
        {kind === "wsl" && (
          <label>
            Distribution (optional)
            <input value={distro} onChange={(event) => setDistro(event.target.value)} />
          </label>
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
        <p className="hint">The hub is started on that machine when it is not running. Nothing is sent unencrypted over a network: stdio runs through the spawned command or ssh.</p>
        {error && <p className="problem">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              onSave({ endpoint: build() }).then(onClose, (reason: Error) => setError(reason.message))
            }
          >
            Save and connect
          </button>
        </div>
      </div>
    </div>
  );
}
