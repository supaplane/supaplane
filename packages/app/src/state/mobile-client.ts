import { SupaplaneClient } from "@echohello/client";

const makeClientId = (): string =>
  `mobile-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

export function createMobileClient(endpoint: string): SupaplaneClient {
  return new SupaplaneClient({
    endpoint,
    clientId: makeClientId(),
    clientType: "mobile",
    capabilities: { reconnect: true, binaryFrames: false },
  });
}
