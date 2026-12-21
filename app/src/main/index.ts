import path from "node:path";
import { HubClient } from "@bot-tavern/client";
import { app, BrowserWindow, ipcMain, session } from "electron";
import { type AppInfo, type ConnectionStatus, IPC } from "../shared/ipc.js";
import { defaultSettings, parseSettings } from "../shared/settings.js";
import { connectTo, DirectHost } from "./core/direct.js";
import { type HubClientLike, HubService } from "./core/hubService.js";
import { inProcessPaths, launchInProcessHub } from "./core/inProcessHub.js";
import { type Loaded, loadSettings, saveSettings } from "./core/settingsStore.js";

// Stamped in by electron.vite.config.ts from BOT_TAVERN_BUILD_REF.
declare const __BUILD_REF__: string;

const appInfo = (): AppInfo => ({ version: app.getVersion(), build: __BUILD_REF__, electron: process.versions.electron });
const versionLabel = () => `${appInfo().version} (${appInfo().build})`;

const direct = new DirectHost(() => launchInProcessHub(process.platform, versionLabel()));
let status: ConnectionStatus = { state: "disconnected" };
let loaded: Loaded = { settings: defaultSettings(process.platform), problem: null };

const send = (channel: string, ...args: unknown[]) => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args);
  }
};

const service = new HubService(
  (endpoint) => new HubClient({ endpoint, requestTimeoutMs: 30000 }) as unknown as HubClientLike,
  {
    event: (name, params) => send(IPC.event, name, params),
    state: (state, detail, hubVersion) => {
      status = { state, detail, hubVersion };
      send(IPC.state, status);
    },
  },
);

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    backgroundColor: "#16181d",
    title: `bot-tavern ${versionLabel()}`,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on("page-title-updated", (event) => event.preventDefault());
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
  loaded = loadSettings(settingsFile, defaultSettings(process.platform));

  ipcMain.handle(IPC.call, (_event, method: unknown, params: unknown) => service.call(method, params));
  ipcMain.handle(IPC.getState, () => status);
  ipcMain.handle(IPC.getInfo, appInfo);
  ipcMain.handle(IPC.getSettings, () => loaded);
  ipcMain.handle(IPC.setSettings, async (_event, raw: unknown) => {
    const settings = parseSettings(raw);
    await connectTo(settings.endpoint, direct, service, inProcessPaths().socketPath);
    saveSettings(settingsFile, settings);
    loaded = { settings, problem: null };
    return settings;
  });

  connectTo(loaded.settings.endpoint, direct, service, inProcessPaths().socketPath).catch((error: Error) => {
    status = { state: "disconnected", detail: error.message };
    send(IPC.state, status);
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  void service
    .stop()
    .then(() => direct.release())
    .finally(() => app.quit());
});
