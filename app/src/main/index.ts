import path from "node:path";
import { HubClient } from "@bot-tavern/client";
import { app, BrowserWindow, ipcMain, session } from "electron";
import { type ConnectionStatus, IPC } from "../shared/ipc.js";
import { DEFAULT_SETTINGS, parseSettings, toEndpoint } from "../shared/settings.js";
import { type HubClientLike, HubService } from "./core/hubService.js";
import { type Loaded, loadSettings, saveSettings } from "./core/settingsStore.js";

let status: ConnectionStatus = { state: "disconnected" };
let loaded: Loaded = { settings: DEFAULT_SETTINGS, problem: null };

const send = (channel: string, ...args: unknown[]) => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args);
  }
};

const service = new HubService(
  (endpoint) => new HubClient({ endpoint, requestTimeoutMs: 30000 }) as unknown as HubClientLike,
  {
    event: (name, params) => send(IPC.event, name, params),
    state: (state, detail) => {
      status = { state, detail };
      send(IPC.state, status);
    },
  },
);

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    backgroundColor: "#16181d",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

// The dev server needs inline scripts and a websocket for hot reload, so the policy applies to the built app only.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

app.whenReady().then(() => {
  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [CSP] } });
    });
  }
  const settingsFile = path.join(app.getPath("userData"), "settings.json");
  loaded = loadSettings(settingsFile);

  ipcMain.handle(IPC.call, (_event, method: unknown, params: unknown) => service.call(method, params));
  ipcMain.handle(IPC.getState, () => status);
  ipcMain.handle(IPC.getSettings, () => loaded);
  ipcMain.handle(IPC.setSettings, (_event, raw: unknown) => {
    const settings = parseSettings(raw);
    saveSettings(settingsFile, settings);
    loaded = { settings, problem: null };
    service.connect(toEndpoint(settings.endpoint));
    return settings;
  });

  service.connect(toEndpoint(loaded.settings.endpoint));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  void service.stop().then(() => app.quit());
});
