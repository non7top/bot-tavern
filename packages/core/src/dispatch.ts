import { type ChatCommandName, type CommandMap, type CommandName, PROTOCOL_VERSION } from "@bot-tavern/protocol";
import type { Core } from "./core.js";
import { CoreError, ERR_INVALID, ERR_METHOD } from "./errors.js";

type Params = Record<string, unknown>;

const invalid = (message: string) => new CoreError(ERR_INVALID, message);

function str(p: Params, key: string): string {
  const value = p[key];
  if (typeof value !== "string") {
    throw invalid(`${key} must be a string`);
  }
  return value;
}

function int(p: Params, key: string): number {
  const value = p[key];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw invalid(`${key} must be an integer`);
  }
  return value;
}

function optStr(p: Params, key: string): string | undefined {
  return p[key] === undefined ? undefined : str(p, key);
}

const forward =
  <K extends Exclude<ChatCommandName, "authenticate" | "ping">>(method: K) =>
  (core: Core, params: Params): Promise<CommandMap[K]["result"]> =>
    core.forwardChat(method, params as CommandMap[K]["params"]);

type Handlers = {
  [K in CommandName]: (core: Core, p: Params, local: boolean) => CommandMap[K]["result"] | Promise<CommandMap[K]["result"]>;
};

const handlers: Handlers = {
  authenticate: (core, p, local) => {
    if (int(p, "protocol") !== PROTOCOL_VERSION) {
      throw invalid(`this core speaks protocol ${PROTOCOL_VERSION}`);
    }
    return { hubName: "core", hubVersion: core.version, capabilities: core.capabilities(local) };
  },
  ping: () => ({}),
  list_projects: (core) => ({ projects: core.listProjects() }),
  add_project: (core, p) => ({
    project: core.addProject({ path: str(p, "path"), title: optStr(p, "title"), machine: optStr(p, "machine") }),
  }),
  rename_project: (core, p) => ({ project: core.renameProject(str(p, "projectId"), str(p, "title")) }),
  remove_project: (core, p) => ({ project: core.removeProject(str(p, "projectId")) }),
  move_project: async (core, p) => ({ project: await core.moveProject(str(p, "projectId"), str(p, "path")) }),
  get_plugin_data: (core, p) => ({ entry: core.getPluginData(str(p, "pluginId"), str(p, "projectId")) }),
  set_plugin_data: (core, p) => ({
    entry: core.setPluginData(str(p, "pluginId"), str(p, "projectId"), p.data, int(p, "expectedRevision")),
  }),
  host_invoke: async (core, p, local) => ({
    result: await core.invokeHost(
      { pluginId: str(p, "pluginId"), op: str(p, "op"), payload: p.payload, machine: optStr(p, "machine") },
      local,
    ),
  }),
  list_rooms: forward("list_rooms"),
  list_messages: forward("list_messages"),
  send_message: forward("send_message"),
  put_file: forward("put_file"),
  get_file: forward("get_file"),
  create_room: forward("create_room"),
  rename_room: forward("rename_room"),
  invite_peer: forward("invite_peer"),
  remove_peer: forward("remove_peer"),
  close_room: forward("close_room"),
  move_room: forward("move_room"),
  set_auto_turns: forward("set_auto_turns"),
  resume_room: forward("resume_room"),
  mute_peer: forward("mute_peer"),
  set_default_responder: forward("set_default_responder"),
  set_role_prompt: forward("set_role_prompt"),
  list_agent_roles: forward("list_agent_roles"),
  set_agent_role: forward("set_agent_role"),
  get_rules: forward("get_rules"),
  set_rules: forward("set_rules"),
  reset_rules: forward("reset_rules"),
  get_hub_settings: forward("get_hub_settings"),
  set_hub_settings: forward("set_hub_settings"),
  react: forward("react"),
  resolve_message: forward("resolve_message"),
  list_card_updates: forward("list_card_updates"),
};

export async function dispatch(core: Core, method: string, params: unknown, local = false): Promise<unknown> {
  if (!Object.hasOwn(handlers, method)) {
    throw new CoreError(ERR_METHOD, `unknown method ${method}`);
  }
  if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
    throw invalid("params must be an object");
  }
  return handlers[method as CommandName](core, (params ?? {}) as Params, local);
}
