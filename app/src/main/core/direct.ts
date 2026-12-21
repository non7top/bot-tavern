import type { Endpoint } from "@bot-tavern/client";
import { type EndpointSetting, type NetworkLookup, toEndpoint } from "../../shared/settings.js";

export interface Running {
  stop(): Promise<void>;
}

/** Owns the hub that runs inside the app, started only while the direct endpoint is selected. */
export class DirectHost {
  private running: Running | null = null;

  constructor(private readonly launch: () => Promise<Running>) {}

  async ensure(): Promise<void> {
    this.running ??= await this.launch();
  }

  async release(): Promise<void> {
    const running = this.running;
    this.running = null;
    await running?.stop();
  }
}

/** Brings the in-app hub up or down to match the setting, then points the service at it. A failed start leaves the service untouched. */
export async function connectTo(
  setting: EndpointSetting,
  host: DirectHost,
  service: { connect(endpoint: Endpoint): void },
  directSocket: string,
  networkFor?: NetworkLookup,
): Promise<void> {
  // Resolve first: a network setting with no trusted hub key must fail before the in-app hub is touched.
  const endpoint = toEndpoint(setting, directSocket, networkFor);
  if (setting.kind === "direct") {
    await host.ensure();
  } else {
    await host.release();
  }
  service.connect(endpoint);
}
