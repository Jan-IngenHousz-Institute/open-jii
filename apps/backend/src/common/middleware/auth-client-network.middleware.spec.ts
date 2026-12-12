import { fromPartial } from "@total-typescript/shoehorn";
import type { IncomingHttpHeaders } from "node:http";
import type { Socket } from "node:net";

import { AUTH_CLIENT_NETWORK_KEY_HEADER } from "@repo/auth/options";

// Other backend specs may have loaded the middleware with the shared auth mock.
vi.hoisted(() => vi.resetModules());
vi.unmock("@repo/auth/server");

async function applyMiddleware(
  headers: IncomingHttpHeaders,
  remoteAddress?: string,
  { firstRequest = false } = {},
) {
  if (firstRequest) vi.resetModules();
  const { setAuthClientNetworkKey } = await import("./auth-client-network.middleware");
  const socket = fromPartial<Socket>({ remoteAddress });
  let continued = false;
  await setAuthClientNetworkKey(fromPartial({ headers, socket }), fromPartial({}), () => {
    continued = true;
  });
  expect(continued).toBe(true);
  return headers[AUTH_CLIENT_NETWORK_KEY_HEADER];
}

async function keyFor(viewer: string, remoteAddress?: string) {
  const key = await applyMiddleware(
    {
      "x-forwarded-for": `${viewer}, 203.0.113.1`,
      [AUTH_CLIENT_NETWORK_KEY_HEADER]: "192.0.2.90",
    },
    remoteAddress,
  );
  expect(key).toMatch(/^fd[\da-f]{2}(?::[\da-f]{4}){7}$/);
  expect(key).not.toContain(viewer);
  return key;
}

describe("setAuthClientNetworkKey", () => {
  it("discards a caller-supplied key when neither the viewer nor peer resolves", async () => {
    const headers = { [AUTH_CLIENT_NETWORK_KEY_HEADER]: "192.0.2.90" };
    expect(await applyMiddleware(headers, "invalid")).toBeUndefined();
    expect(headers).not.toHaveProperty(AUTH_CLIENT_NETWORK_KEY_HEADER);
  });

  it("uses the peer's key for a missing, single-entry or malformed forwarded chain", async () => {
    const peer = "10.0.0.1";
    const key = await keyFor(peer);
    expect(await applyMiddleware({}, peer, { firstRequest: true })).toBe(key);
    expect(await applyMiddleware({ "x-forwarded-for": "192.0.2.1" }, `::ffff:${peer}`)).toBe(key);
    expect(await applyMiddleware({ "x-forwarded-for": "invalid, 203.0.113.1" }, peer)).toBe(key);
    expect(await applyMiddleware({}, "10.0.0.2")).toBe(await keyFor("10.0.0.2"));
    expect(await applyMiddleware({}, "10.0.0.2")).not.toBe(key);
  });

  it("groups IPv6 peers by /64", async () => {
    const key = await applyMiddleware({}, "fd00:0:0:1::1", { firstRequest: true });
    expect(key).toBe(await keyFor("fd00:0:0:1::2"));
    expect(await applyMiddleware({}, "fd00:0:0:2::1")).not.toBe(await keyFor("fd00:0:0:1::2"));
  });

  it("uses a resolved viewer regardless of the connection's peer", async () => {
    expect(await keyFor("192.0.2.1", "10.0.0.1")).toBe(await keyFor("192.0.2.1", "fd00::1"));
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
