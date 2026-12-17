import { SupaplaneError } from "@echohello/protocol";
import type { DesktopConnectionInfo, SupaplaneDesktopBridge } from "../desktop-bridge.js";

export class WorkbenchError extends SupaplaneError {
  constructor(message: string) {
    super({ code: "bad_request", message });
    this.name = "WorkbenchError";
  }
}

export interface RendererConnection {
  endpoint: string;
  clientType: "web" | "desktop";
  authToken?: string;
}

export function validateEndpoint(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new WorkbenchError("Enter a valid ws:// or wss:// daemon address.");
  }
  if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new WorkbenchError(
      "Use a ws:// or wss:// address without embedded credentials or a fragment.",
    );
  }
  return url.toString();
}

export async function rendererConnection(
  location: Pick<Location, "protocol" | "host">,
  desktop?: Pick<SupaplaneDesktopBridge, "getConnectionInfo">,
): Promise<RendererConnection> {
  if (desktop) {
    const info: DesktopConnectionInfo = await desktop.getConnectionInfo();
    return {
      endpoint: validateEndpoint(info.endpoint),
      clientType: "desktop",
      ...(info.authToken ? { authToken: info.authToken } : {}),
    };
  }
  if (!["http:", "https:"].includes(location.protocol) || !location.host) {
    throw new WorkbenchError(
      "The desktop connection bridge is unavailable. Restart Supaplane to reconnect.",
    );
  }
  return {
    endpoint: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
    clientType: "web",
  };
}
