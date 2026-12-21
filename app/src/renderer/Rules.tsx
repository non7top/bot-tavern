import type { HubSettings, RulesInfo } from "@bot-tavern/protocol";
import { useEffect, useState } from "react";

interface Props {
  onClose(): void;
}

export function RulesDialog({ onClose }: Props) {
  const [info, setInfo] = useState<RulesInfo | null>(null);
  const [settings, setSettings] = useState<HubSettings | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const show = (next: RulesInfo) => {
    setInfo(next);
    setText(next.rules);
    setError(null);
  };

  useEffect(() => {
    window.tavern.call("get_rules", {}).then(
      (reply) => {
        const loaded = reply as RulesInfo;
        setInfo(loaded);
        setText(loaded.rules);
      },
      (reason: Error) => setError(reason.message),
    );
    window.tavern.call("get_hub_settings", {}).then(
      (reply) => setSettings(reply as HubSettings),
      (reason: Error) => setError(reason.message),
    );
  }, []);

  const save = () =>
    window.tavern.call("set_rules", { rules: text }).then(
      (reply) => {
        show(reply as RulesInfo);
        onClose();
      },
      (reason: Error) => setError(reason.message),
    );

  const reset = () =>
    window.tavern.call("reset_rules", {}).then(
      (reply) => show(reply as RulesInfo),
      (reason: Error) => setError(reason.message),
    );

  const setBatching = (batchUnaddressed: boolean) =>
    window.tavern.call("set_hub_settings", { batchUnaddressed }).then(
      (reply) => {
        setSettings(reply as HubSettings);
        setError(null);
      },
      (reason: Error) => setError(reason.message),
    );

  return (
    <div className="dialog-backdrop">
      <div className="dialog wide" role="dialog" aria-label="Room settings">
        <h2>Room settings</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings?.batchUnaddressed ?? false}
            disabled={!settings}
            onChange={(event) => void setBatching(event.target.checked)}
          />
          Batch messages that are not for an agent
        </label>
        <p className="hint">
          Off: every agent is woken by every message, including ones aimed at someone else. On: such a message waits and rides with the next message that is for that agent, so
          agents stop answering "not for me". Takes effect at once and is kept by the hub.
        </p>
        <h3>Room rules</h3>
        <p className="hint">
          Every agent is given this text with the first message it gets, and again after a change. {info?.custom ? "These are your own rules." : "These are the built-in rules."}
        </p>
        <textarea aria-label="Room rules" value={text} disabled={!info} onChange={(event) => setText(event.target.value)} />
        {error && <p className="problem">{error}</p>}
        <div className="buttons">
          <button type="button" disabled={!info || (!info.custom && text === info.defaultRules)} onClick={() => void reset()}>
            Reset rules to default
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" disabled={!info || text === info.rules} onClick={() => void save()}>
            Save rules
          </button>
        </div>
      </div>
    </div>
  );
}
