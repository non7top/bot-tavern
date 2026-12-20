/// <reference types="vite/client" />
import type { TavernApi } from "../shared/ipc.js";

declare global {
  interface Window {
    tavern: TavernApi;
  }
}
