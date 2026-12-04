import { fromPartial } from "@total-typescript/shoehorn";
import type { IncomingHttpHeaders } from "node:http";

import { AUTH_CLIENT_NETWORK_KEY_HEADER } from "@repo/auth/options";

import { setAuthClientNetworkKey } from "./auth-client-network.middleware";

// Other backend specs may have loaded the middleware with the shared auth mock.
vi.hoisted(() => vi.resetModules());
vi.unmock("@repo/auth/server");

async function applyMiddleware(headers: IncomingHttpHeaders) {
  await setAuthClientNetworkKey(fromPartial({ headers }), fromPartial({}), () => undefined);
  return headers[AUTH_CLIENT_NETWORK_KEY_HEADER];
}

async function keyFor(viewer: string) {
  const key = await applyMiddleware({
    "x-forwarded-for": `${viewer}, 203.0.113.1`,
    [AUTH_CLIENT_NETWORK_KEY_HEADER]: "192.0.2.90",
  });
  expect(key).toMatch(/^fd[\da-f]{2}(?::[\da-f]{4}){7}$/);
  expect(key).not.toContain(viewer);
  return key;
}

describe("setAuthClientNetworkKey", () => {
  it("discards a caller-supplied key when the forwarded chain has no viewer", async () => {
    const headers = { [AUTH_CLIENT_NETWORK_KEY_HEADER]: "192.0.2.90" };
    expect(await applyMiddleware(headers)).toBeUndefined();
    expect(headers).not.toHaveProperty(AUTH_CLIENT_NETWORK_KEY_HEADER);
  });

  it("writes a stable IPv6 key for each IPv4 viewer", async () => {
    const key = await keyFor("192.0.2.1");
    expect(await keyFor("192.0.2.1")).toBe(key);
    expect(await keyFor("192.0.2.2")).not.toBe(key);
  });

  it("groups IPv6 viewers by /64", async () => {
    const key = await keyFor("2001:db8:0:1::1");
    expect(await keyFor("2001:db8:0:1::2")).toBe(key);
    expect(await keyFor("2001:db8:0:2::1")).not.toBe(key);
  });

  it.each([
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["2001:0DB8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
    ["2001:db8::", "2001:db8::1"],
    ["::1:0:0:0:1", "0:0:0:1::2"],
  ])("uses the same key for %s and %s", async (first, second) => {
    expect(await keyFor(first)).toBe(await keyFor(second));
  });
});
