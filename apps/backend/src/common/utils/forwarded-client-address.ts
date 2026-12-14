import { isIP } from "node:net";

export function normalizeClientAddress(value: string | undefined): string | undefined {
  if (!value || value.includes("%")) return undefined;
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return undefined;

  const address = new URL(`http://[${value}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(address);
  if (!mapped) return address;

  const high = Number.parseInt(mapped[1], 16);
  const low = Number.parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export function splitForwardedChain(header: string | string[] | undefined): string[] {
  const raw = Array.isArray(header) ? header.join(",") : header;
  return raw?.trim() ? raw.split(",") : [];
}

export function resolveForwardedClientAddress(
  header: string | string[] | undefined,
  { allowSingleHop = false } = {},
): string | undefined {
  // CloudFront appends the viewer and the load balancer appends the edge, in that order.
  const chain = splitForwardedChain(header);
  const edge = normalizeClientAddress(chain.pop()?.trim());
  const viewer = chain.pop()?.trim();
  if (!edge) return undefined;
  if (viewer === undefined) return allowSingleHop ? edge : undefined;
  return normalizeClientAddress(viewer);
}

export function clientNetwork(address: string): string {
  if (!address.includes(":")) return address;

  const [left, right] = address.split("::");
  const leading = left ? left.split(":") : [];
  if (leading.length >= 4) return leading.slice(0, 4).join(":");

  const trailing = right ? right.split(":") : [];
  const zeros = Array<string>(8 - leading.length - trailing.length).fill("0");
  return [...leading, ...zeros, ...trailing].slice(0, 4).join(":");
}
