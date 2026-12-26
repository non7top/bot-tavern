import { useState } from "react";
import { fileName, fromBase64 } from "../../renderer/attachments.js";

/** Asks the hub for the file and hands it to the system's save dialog. */
export function FileButton({ path }: { path: string }) {
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setProblem(null);
    try {
      const { data } = (await window.tavern.call("get_file", { path })) as { data: string };
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([fromBase64(data)]));
      link.download = fileName(path);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <div className="file">
      <button type="button" title={path} onClick={() => void save()}>
        Save {fileName(path)}
      </button>
      {problem && <span className="failures">{problem}</span>}
    </div>
  );
}
