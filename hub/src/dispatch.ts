import {
  type ChatCommandMap,
  type ChatCommandName,
  HUB_PEER_NAME,
  type MessageAction,
  PROTOCOL_VERSION,
} from "@bot-tavern/protocol";
import { ERR_INVALID, type Hub, HubError } from "./hub.js";

export const ERR_PARSE = -32700;
export const ERR_REQUEST = -32600;
export const ERR_METHOD = -32601;
export const ERR_INTERNAL = -32603;

type Params = Record<string, unknown>;

const invalid = (message: string) => new HubError(ERR_INVALID, message);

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

function optInt(p: Params, key: string): number | undefined {
  return p[key] === undefined ? undefined : int(p, key);
}

function optStr(p: Params, key: string): string | undefined {
  return p[key] === undefined ? undefined : str(p, key);
}

function bool(p: Params, key: string): boolean {
  const value = p[key];
  if (typeof value !== "boolean") {
    throw invalid(`${key} must be a boolean`);
  }
  return value;
}

function optBool(p: Params, key: string): boolean | undefined {
  return p[key] === undefined ? undefined : bool(p, key);
}

const ACTIONS: readonly string[] = ["release", "archive", "assign"] satisfies MessageAction[];

type Handlers = {
  [K in ChatCommandName]: (hub: Hub, p: Params) => ChatCommandMap[K]["result"] | Promise<ChatCommandMap[K]["result"]>;
};

/** One entry per protocol command; the type makes a missing or mistyped one a compile error. */
const handlers: Handlers = {
  authenticate: (hub, p) => {
    if (int(p, "protocol") !== PROTOCOL_VERSION) {
      throw invalid(`this hub speaks protocol ${PROTOCOL_VERSION}`);
    }
    return { hubName: HUB_PEER_NAME, hubVersion: hub.version };
  },
  ping: () => ({}),
  list_rooms: (hub) => ({ rooms: hub.listRooms() }),
  list_messages: (hub, p) => ({ messages: hub.listMessages(str(p, "roomId"), optInt(p, "before"), optInt(p, "limit")) }),
  send_message: async (hub, p) => ({ messageId: await hub.postUserMessage(str(p, "roomId"), str(p, "text")) }),
  put_file: (hub, p) => ({ path: hub.putFile(str(p, "roomId"), str(p, "name"), str(p, "data")) }),
  get_file: (hub, p) => ({ data: hub.getFile(str(p, "path")) }),
  create_room: (hub, p) => ({ room: hub.createRoom(str(p, "title")) }),
  rename_room: (hub, p) => ({ room: hub.renameRoom(str(p, "roomId"), str(p, "title")) }),
  invite_peer: async (hub, p) => ({ room: await hub.invitePeer(str(p, "roomId"), str(p, "sessionId")) }),
  remove_peer: async (hub, p) => ({ room: await hub.removePeer(str(p, "roomId"), str(p, "handle")) }),
  close_room: async (hub, p) => {
    await hub.closeRoom(str(p, "roomId"));
    return {};
  },
  move_room: (hub, p) => ({ roomId: hub.moveRoom(str(p, "from"), str(p, "to")) }),
  set_auto_turns: (hub, p) => ({ room: hub.setAutoTurns(str(p, "roomId"), int(p, "max")) }),
  resume_room: async (hub, p) => ({ room: await hub.resumeRoom(str(p, "roomId"), optInt(p, "turns")) }),
  mute_peer: async (hub, p) => ({ room: await hub.mutePeer(str(p, "roomId"), str(p, "handle"), bool(p, "muted")) }),
  set_default_responder: (hub, p) => ({
    room: hub.setDefaultResponder(str(p, "roomId"), p.handle === null ? null : str(p, "handle")),
  }),
  set_role_prompt: (hub, p) => ({ room: hub.setRolePrompt(str(p, "roomId"), str(p, "handle"), str(p, "rolePrompt")) }),
  list_agent_roles: (hub) => ({ roles: hub.listAgentRoles() }),
  set_agent_role: (hub, p) => ({ roles: hub.setAgentRole(str(p, "agent"), str(p, "rolePrompt")) }),
  get_rules: (hub) => hub.getRules(),
  set_rules: (hub, p) => hub.setRules(str(p, "rules")),
  reset_rules: (hub) => hub.resetRules(),
  get_hub_settings: (hub) => hub.getSettings(),
  set_hub_settings: (hub, p) => hub.setSettings({ batchUnaddressed: optBool(p, "batchUnaddressed") }),
  react: (hub, p) => ({ message: hub.react(str(p, "messageId"), str(p, "emoji")) }),
  list_card_updates: (hub, p) => hub.listCardUpdates(int(p, "after")),
  resolve_message: async (hub, p) => {
    const action = str(p, "action");
    if (!ACTIONS.includes(action)) {
      throw invalid(`action must be one of ${ACTIONS.join(", ")}`);
    }
    return {
      message: await hub.resolveMessage(str(p, "messageId"), action as MessageAction, optStr(p, "roomId"), optStr(p, "handle")),
    };
  },
};

export async function dispatch(hub: Hub, method: string, params: unknown): Promise<unknown> {
  if (!Object.hasOwn(handlers, method)) {
    throw new HubError(ERR_METHOD, `unknown method ${method}`);
  }
  if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
    throw invalid("params must be an object");
  }
  return handlers[method as ChatCommandName](hub, (params ?? {}) as Params);
}
