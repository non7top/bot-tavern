import path from "node:path";
import { HubClient, pinHub } from "@bot-tavern/client";
import { LAUNCHER_PLUGIN_ID } from "@bot-tavern/protocol";
import { app, BrowserWindow, ipcMain, safeStorage, session } from "electron";
import { runAsg } from "../plugins/asg/run.js";
import type { AsgReply } from "../plugins/asg/shared.js";
import { type AppInfo, type ConnectionStatus, IPC, type PrefsReport } from "../shared/ipc.js";
import { DEFAULT_PREFS, parsePrefs } from "../shared/prefs.js";
import { type AppKey, defaultSettings, type NetworkLookup, parseSettings, parseTrustInput } from "../shared/settings.js";
import { AppLog, describeEndpoint, StderrTail, withTail } from "./core/appLog.js";
import { CoreManager } from "./core/coreManager.js";
import { installElectronCryptoShim } from "./core/cryptoShim.js";
import { DirectHost } from "./core/direct.js";
import { HubPins } from "./core/hubPins.js";
import { type HubClientLike, HubService } from "./core/hubService.js";
import { IdentityStore, type SecretBox } from "./core/identityStore.js";
import { inProcessPaths, launchInProcessHub } from "./core/inProcessHub.js";
import { type LoadedPrefs, loadPrefs, savePrefs } from "./core/prefsStore.js";
import { createDefaultPluginHost } from "./core/pluginHost.js";
import { pushPrefs } from "./core/prefsSync.js";
import { type Loaded, loadSettings, saveSettings } from "./core/settingsStore.js";

installElectronCryptoShim();

// Stamped in by electron.vite.config.ts from BOT_TAVERN_BUILD_REF.
declare const __BUILD_REF__: string;

const appInfo = (): AppInfo => ({ version: app.getVersion(), build: __BUILD_REF__, electron: process.versions.electron });
const versionLabel = () => `${appInfo().version} (${appInfo().build})`;

// Electron's Linux fallback "basic_text" stores the secret as readable text, so it counts as no keystore.
const keystore: SecretBox = {
  available: () =>
    safeStorage.isEncryptionAvailable() && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"),
  encrypt: (text) => safeStorage.encryptString(text).toString("base64"),
  decrypt: (text) => safeStorage.decryptString(Buffer.from(text, "base64")),
};

const direct = new DirectHost(() => launchInProcessHub(process.platform, versionLabel()));
let coreManager: CoreManager | null = null;
let status: ConnectionStatus = { state: "disconnected" };
let chatPrefsSynced = false;
let loaded: Loaded = { settings: defaultSettings(process.platform), problem: null };
let prefs: LoadedPrefs = { prefs: DEFAULT_PREFS, problem: null };
let hubProblem: string | null = null;

const prefsReport = (): PrefsReport => ({ prefs: prefs.prefs, problem: prefs.problem ?? hubProblem });

const syncPrefs = () =>
  pushPrefs((method, params) => service.call(method, params), prefs.prefs).then(
    () => {
      hubProblem = null;
      chatPrefsSynced = true;
    },
    (error: Error) => {
      hubProblem = `the hub did not take your room settings: ${error.message}`;
    },
  );

const send = (channel: string, ...args: unknown[]) => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args);
  }
};

const log = new AppLog(path.join(app.getPath("userData"), "logs", "app.log"));
const stderrTail = new StderrTail();

const makeLoggedClient = (endpoint: Parameters<typeof describeEndpoint>[0]) => {
  log.info(`connecting: ${describeEndpoint(endpoint)}`);
  stderrTail.clear();
  const onLog = (text: string) => {
    for (const line of stderrTail.push(text)) {
      log.info(`hub process: ${line}`);
    }
  };
  return new HubClient({ endpoint, requestTimeoutMs: 30000, onLog });
};

const service = new HubService(
  (endpoint) => makeLoggedClient(endpoint) as unknown as HubClientLike,
  {
    event: (name, params) => {
      send(IPC.event, name, params);
      if (status.state === "connected" && (name === "chat_resync" || (name === "rooms_snapshot" && !chatPrefsSynced))) {
        void syncPrefs();
      }
    },
    state: (state, detail, hubVersion, capabilities) => {
      const shown = state === "disconnected" ? withTail(detail, stderrTail.text()) : detail;
      log.write(state === "disconnected" ? "ERROR" : "INFO", `hub ${state}${shown ? `: ${shown}` : ""}${hubVersion ? ` (hub ${hubVersion})` : ""}`);
      if (state === "disconnected") {
        chatPrefsSynced = false;
      }
      status = { state, detail: shown, hubVersion, capabilities };
      send(IPC.state, status);
      if (state === "connected" && !capabilities?.projects) {
        void syncPrefs();
      }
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
  let customTitle = false;
  win.on("page-title-updated", (event, title) => {
    if (!customTitle && title === "bot-tavern") {
      event.preventDefault();
      return;
    }
    customTitle = true;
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
  loaded = loadSettings(settingsFile, defaultSettings(process.platform));
  log.info(`bot-tavern ${versionLabel()} starting on ${process.platform}, electron ${process.versions.electron}, endpoint ${loaded.settings.endpoint.kind}`);
  if (loaded.problem) {
    log.error(`settings ignored: ${loaded.problem}`);
  }
  const identities = new IdentityStore(path.join(app.getPath("userData"), "identity.json"), keystore);
  const pins = new HubPins(path.join(app.getPath("userData"), "hub-keys.json"));
  const networkFor: NetworkLookup = (setting) => {
    const hubKey = pins.get(setting.host, setting.port);
    return hubKey ? { hubKey, identity: identities.load().identity } : undefined;
  };
  const manager = new CoreManager({
    directHost: direct,
    service,
    paths: {
      stateDir: path.join(app.getPath("userData"), "core"),
      directSocket: inProcessPaths().socketPath,
      version: versionLabel(),
    },
    networkFor,
    makeChatClient: (target) => {
      const client = makeLoggedClient(target.endpoint);
      return {
        get state() {
          return client.state;
        },
        start: () => client.start(),
        stop: () => client.stop(),
        call: (method, params) => client.call(method as never, params as never) as never,
        on: (name, handler) => client.on(name as never, handler as never),
        onState: (handler) =>
          client.onState((chatState, detail) => {
            const shown = chatState === "disconnected" ? withTail(detail, stderrTail.text()) : detail;
            log.write(chatState === "disconnected" ? "ERROR" : "INFO", `chat (${target.machine}) ${chatState}${shown ? `: ${shown}` : ""}`);
            handler(chatState, shown);
          }),
      };
    },
    onChatError: (machine, error) => {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`chat (${machine}) failed: ${message}`);
    },
  });
  coreManager = manager;
  const prefsFile = path.join(app.getPath("userData"), "prefs.json");
  prefs = loadPrefs(prefsFile);

  ipcMain.handle(IPC.call, (_event, method: unknown, params: unknown) => service.call(method, params));
  ipcMain.handle(IPC.getState, () => status);
  ipcMain.handle(IPC.getInfo, appInfo);
  ipcMain.handle(IPC.getSettings, () => loaded);
  ipcMain.handle(IPC.getAppKey, (): AppKey => {
    try {
      return { id: identities.load().id, problem: null };
    } catch (error) {
      return { id: null, problem: (error as Error).message };
    }
  });
  const pluginHost = createDefaultPluginHost(async (endpoint, request) => {
    if (status.capabilities?.hostRunner) {
      const { machine, ...payload } = request;
      const reply = (await service.call("host_invoke", {
        pluginId: "asg",
        op: request.op,
        payload,
        ...(machine ? { machine } : {}),
      })) as { result: AsgReply };
      return reply.result;
    }
    return runAsg(endpoint, request);
  }, async (op, payload, machine) => {
    const reply = (await service.call("host_invoke", {
      pluginId: LAUNCHER_PLUGIN_ID,
      op,
      payload,
      ...(machine ? { machine } : {}),
    })) as { result: unknown };
    return reply.result;
  });
  ipcMain.handle(IPC.getPrefs, prefsReport);
  ipcMain.handle(IPC.pluginInvoke, (_event, pluginId: unknown, op: unknown, payload: unknown) =>
    pluginHost.invoke(pluginId, op, payload, { endpoint: loaded.settings.endpoint }),
  );
  ipcMain.handle(IPC.setPrefs, async (_event, raw: unknown) => {
    const next = parsePrefs(raw);
    if (status.state === "connected" && (!status.capabilities || status.capabilities.chat)) {
      await pushPrefs((method, params) => service.call(method, params), next).catch((error: Error) => {
        if (!/no chat integration connected/.test(error.message)) {
          throw error;
        }
      });
    }
    savePrefs(prefsFile, next);
    prefs = { prefs: next, problem: null };
    hubProblem = null;
    return prefsReport();
  });
  const failureLogged = <T>(what: string, run: () => Promise<T>): Promise<T> =>
    run().catch((error: Error) => {
      log.error(`${what} failed: ${error.message}`);
      throw error;
    });
  ipcMain.handle(IPC.setSettings, (_event, raw: unknown) =>
    failureLogged("saving the connection", async () => {
      const settings = parseSettings(raw);
      await manager.connect(settings);
      saveSettings(settingsFile, settings);
      loaded = { settings, problem: null };
      return settings;
    }),
  );
  ipcMain.handle(IPC.trustHub, (_event, raw: unknown) =>
    failureLogged("trusting the hub", async () => {
      const input = parseTrustInput(raw);
      log.info(`checking the key of ${input.host}:${input.port} against id ${input.keyId}`);
      identities.load();
      pins.put(input.host, input.port, await pinHub(input));
      log.info(`trusting ${input.host}:${input.port}; this app's key id is ${identities.load().id}`);
      const settings = parseSettings({
        endpoint: { kind: "network", host: input.host, port: input.port, client: input.client },
        ...(loaded.settings.core ? { core: loaded.settings.core } : {}),
        ...(loaded.settings.allowSpawn ? { allowSpawn: true } : {}),
      });
      await manager.connect(settings);
      saveSettings(settingsFile, settings);
      loaded = { settings, problem: null };
      return settings;
    }),
  );

  manager.connect(loaded.settings).catch((error: Error) => {
    log.error(`connect failed: ${error.message}`);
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
  void (coreManager ? coreManager.stop() : service.stop().then(() => direct.release())).finally(() => app.quit());
});
