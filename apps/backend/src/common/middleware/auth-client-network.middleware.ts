import { Logger } from "@nestjs/common";
import { createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BlockList } from "node:net";

import { AUTH_CLIENT_NETWORK_KEY_HEADER } from "@repo/auth/options";
import { auth } from "@repo/auth/server";

import {
  normalizeClientAddress,
  resolveForwardedClientAddress,
  splitForwardedChain,
} from "../utils/forwarded-client-address";

const logger = new Logger("AuthClientNetwork");
const privateNetworks = new BlockList();
privateNetworks.addSubnet("10.0.0.0", 8, "ipv4");
privateNetworks.addSubnet("172.16.0.0", 12, "ipv4");
privateNetworks.addSubnet("192.168.0.0", 16, "ipv4");
privateNetworks.addSubnet("fc00::", 7, "ipv6");
let warnedAboutForwardedChain = false;

function connectionPeer(request: IncomingMessage): string | undefined {
  const peer = normalizeClientAddress(request.socket.remoteAddress);
  if (!warnedAboutForwardedChain) {
    warnedAboutForwardedChain = true;
    logger.warn({
      msg: "Auth request has no resolvable forwarded viewer",
      forwardedEntries: splitForwardedChain(request.headers["x-forwarded-for"]).length,
      peerIsPrivate: peer
        ? privateNetworks.check(peer, peer.includes(":") ? "ipv6" : "ipv4")
        : null,
    });
  }
  return peer;
}

function clientNetwork(address: string): string {
  if (!address.includes(":")) return address;

  const [left, right] = address.split("::");
  const leading = left ? left.split(":") : [];
  if (leading.length >= 4) return leading.slice(0, 4).join(":");

  const trailing = right ? right.split(":") : [];
  const zeros = Array<string>(8 - leading.length - trailing.length).fill("0");
  return [...leading, ...zeros, ...trailing].slice(0, 4).join(":");
}

function makeClientNetworkKey(address: string, secret: string): string {
  const key = createHmac("sha256", secret).update("openjii/auth/rate-limit/v1").digest();
  const digest = createHmac("sha256", key).update(clientNetwork(address)).digest("hex");
  // Better Auth accepts an IP literal, so encode 120 bits in the IPv6 unique local range.
  return `fd${digest.slice(0, 30)}`.replace(/.{4}(?=.)/g, "$&:");
}

export async function setAuthClientNetworkKey(
  request: IncomingMessage,
  _response: ServerResponse,
  next: () => void | Promise<void>,
): Promise<void> {
  delete request.headers[AUTH_CLIENT_NETWORK_KEY_HEADER];
  const address =
    resolveForwardedClientAddress(request.headers["x-forwarded-for"]) ?? connectionPeer(request);
  if (address) {
    const { secret } = await auth.$context;
    request.headers[AUTH_CLIENT_NETWORK_KEY_HEADER] = makeClientNetworkKey(address, secret);
  }
  return next();
}
