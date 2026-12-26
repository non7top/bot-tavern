export const ERR_PARSE = -32700;
export const ERR_REQUEST = -32600;
export const ERR_METHOD = -32601;
export const ERR_INVALID = -32602;
export const ERR_INTERNAL = -32603;
export const ERR_NOT_FOUND = -32001;
export const ERR_CONFLICT = -32002;
export const ERR_UNAVAILABLE = -32003;

export class CoreError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
