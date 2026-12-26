declare const __CORE_VERSION__: string | undefined;

/** Stamped in when the packed core is built ("0.4.0 (abc12345)"); unbundled builds report "dev". */
export const CORE_VERSION: string = typeof __CORE_VERSION__ === "string" ? __CORE_VERSION__ : "dev";
