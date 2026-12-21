import type { CommandName } from "@bot-tavern/protocol";
import type { Prefs } from "../../shared/prefs.js";

type Call = (method: CommandName, params: unknown) => Promise<unknown>;

/** The hub keeps nothing between runs, so every connect sends the user's choices again. */
export async function pushPrefs(call: Call, prefs: Prefs): Promise<void> {
  await call("set_hub_settings", { batchUnaddressed: prefs.batchUnaddressed });
  if (prefs.rules === null) {
    await call("reset_rules", {});
  } else {
    await call("set_rules", { rules: prefs.rules });
  }
}
