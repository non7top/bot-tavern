import { PLUGINS } from "./index.js";

interface Props {
  enabled: readonly string[];
  onChange(enabled: string[]): void;
  onClose(): void;
}

export function PluginsDialog({ enabled, onChange, onClose }: Props) {
  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-label="Plugins">
        <h2>Plugins</h2>
        {PLUGINS.map((plugin) => (
          <div key={plugin.id}>
            <label className="check">
              <input
                type="checkbox"
                checked={enabled.includes(plugin.id)}
                onChange={(event) => onChange(event.target.checked ? [...enabled, plugin.id] : enabled.filter((id) => id !== plugin.id))}
              />
              {plugin.title}
            </label>
            <p className="hint">{plugin.description}</p>
          </div>
        ))}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
