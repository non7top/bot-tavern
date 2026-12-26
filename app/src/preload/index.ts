import { contextBridge, ipcRenderer } from "electron";
import { type ConnectionStatus, IPC, type TavernApi } from "../shared/ipc.js";

const api: TavernApi = {
  call: (method, params) => ipcRenderer.invoke(IPC.call, method, params),
  onEvent: (handler) => {
    const listener = (_: unknown, name: Parameters<typeof handler>[0], params: unknown) => handler(name, params);
    ipcRenderer.on(IPC.event, listener);
    return () => ipcRenderer.removeListener(IPC.event, listener);
  },
  onState: (handler) => {
    const listener = (_: unknown, status: ConnectionStatus) => handler(status);
    ipcRenderer.on(IPC.state, listener);
    return () => ipcRenderer.removeListener(IPC.state, listener);
  },
  getState: () => ipcRenderer.invoke(IPC.getState),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (settings) => ipcRenderer.invoke(IPC.setSettings, settings),
  trustHub: (input) => ipcRenderer.invoke(IPC.trustHub, input),
  getAppKey: () => ipcRenderer.invoke(IPC.getAppKey),
  getInfo: () => ipcRenderer.invoke(IPC.getInfo),
  getPrefs: () => ipcRenderer.invoke(IPC.getPrefs),
  setPrefs: (prefs) => ipcRenderer.invoke(IPC.setPrefs, prefs),
  pluginInvoke: (pluginId, op, payload) => ipcRenderer.invoke(IPC.pluginInvoke, pluginId, op, payload),
};

contextBridge.exposeInMainWorld("tavern", api);
