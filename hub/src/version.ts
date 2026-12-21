declare const __HUB_VERSION__: string | undefined;

/** Stamped in when the packed hub is built ("0.4.0 (abc12345)"); a build that is not bundled reports "dev". */
export const HUB_VERSION: string = typeof __HUB_VERSION__ === "string" ? __HUB_VERSION__ : "dev";
