import { SupaplaneClient } from "@echohello/client";

const ID_RADIX = 36;
const RANDOM_SUFFIX_END = 10;

const makeClientId = (): string =>
  `mobile-${Math.random().toString(ID_RADIX).slice(2, RANDOM_SUFFIX_END)}${Date.now().toString(ID_RADIX)}`;

export function createMobileClient(endpoint: string): SupaplaneClient {
  return new SupaplaneClient({
    endpoint,
    clientId: makeClientId(),
    clientType: "mobile",
    capabilities: { reconnect: true, binaryFrames: false },
  });
}
