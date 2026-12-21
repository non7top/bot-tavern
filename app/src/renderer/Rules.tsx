import type { RulesInfo } from "@bot-tavern/protocol";
import { useEffect, useState } from "react";
import type { Prefs } from "../shared/prefs.js";

interface Props {
  onClose(): void;
}

export function RulesDialog({ onClose }: Props) {
  const [saved, setSaved] = useState<Prefs | null>(null);
  const [defaultRules, setDefaultRules] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [batch, setBatch] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fail = (reason: Error) => setError(reason.message);
    void Promise.all([window.tavern.getPrefs(), window.tavern.call("get_rules", {})]).then(([report, rules]) => {
      const builtIn = (rules as RulesInfo).defaultRules;
      setSaved(report.prefs);
      setDefaultRules(builtIn);
      setText(report.prefs.rules ?? builtIn);
      setBatch(report.prefs.batchUnaddressed);
      setError(report.problem);
    }, fail);
  }, []);

  const ready = saved !== null && defaultRules !== null;
  const next = (): Prefs => ({ rules: text.trim() === defaultRules ? null : text, batchUnaddressed: batch });
  const changed = ready && (next().rules !== saved.rules || batch !== saved.batchUnaddressed);

  const save = () =>
    window.tavern.setPrefs(next()).then(onClose, (reason: Error) => setError(reason.message));

  return (
    <div className="dialog-backdrop">
      <div className="dialog wide" role="dialog" aria-label="Room settings">
        <h2>Room settings</h2>
        <p className="hint">Kept by this app and sent to the hub each time it connects.</p>
        <label className="check">
          <input type="checkbox" checked={batch} disabled={!ready} onChange={(event) => setBatch(event.target.checked)} />
          Batch messages that are not for an agent
        </label>
        <p className="hint">
          Off: every agent is woken by every message, including ones aimed at someone else. On: such a message waits and rides with the next message that is for that agent, so agents stop answering "not for me".
        </p>
        <h3>Room rules</h3>
        <p className="hint">Every agent is given this text with the first message it gets, and again after a change.</p>
        <textarea aria-label="Room rules" value={text} disabled={!ready} onChange={(event) => setText(event.target.value)} />
        {error && <p className="problem">{error}</p>}
        <div className="buttons">
          <button type="button" disabled={!ready || text === defaultRules} onClick={() => setText(defaultRules ?? "")}>
            Reset rules to default
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={!changed} onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
