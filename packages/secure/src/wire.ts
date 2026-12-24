/** First byte of the first frame a client sends: ask for the hub's public key, or start the handshake. */
export const OP_KEY = 1;
export const OP_HELLO = 2;

/** Idle time before the OS starts TCP keepalive probes, so a dead peer is noticed in minutes, not hours. */
export const KEEPALIVE_MS = 30000;
