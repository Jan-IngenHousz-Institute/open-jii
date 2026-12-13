import { labOrigins } from "../../../../common/http/label-origin.ts";
import type { LabOrigin } from "../../../../common/http/label-origin.ts";
import { seedLabelCode } from "../models/label.ts";

export function parseSeedScan(
  value: string,
  origin: LabOrigin,
): { kind: "seed"; code: string } | { kind: "instrument"; tag: string } | null {
  const text = value.trim();
  if (text.length > 2048) return null;
  let candidate = text.toUpperCase();
  let kind: "seed" | "instrument" | undefined;
  if (text.startsWith("/") || text.includes(":")) {
    try {
      if (text.startsWith("//")) return null;
      const url = new URL(text, origin);
      if (url.search || url.hash || url.username || url.password) return null;
      const legacy = origin === labOrigins.prod && url.origin === "https://equipment.openjii.org";
      if (url.protocol !== "https:" || url.port || (url.origin !== origin && !legacy)) return null;
      const seed = url.pathname.match(/^\/l\/([^/]+)$/);
      const instrument = url.pathname.match(/^\/assets\/([^/]+)$/);
      if (seed) {
        candidate = decodeURIComponent(seed[1]).toUpperCase();
        kind = "seed";
      } else if (instrument) {
        candidate = decodeURIComponent(instrument[1]).toUpperCase();
        kind = "instrument";
      } else return null;
    } catch {
      return null;
    }
  }
  if (kind !== "instrument" && seedLabelCode.safeParse(candidate).success)
    return { kind: "seed", code: candidate };
  if (kind !== "seed" && /^[A-Z]{2,8}-\d+$/.test(candidate))
    return { kind: "instrument", tag: candidate };
  return null;
}

export function seedScanError(value: string, origin: LabOrigin) {
  const text = value.trim();
  const invalid =
    "Enter a seed label code (S followed by eight characters), its QR URL, or an instrument tag.";
  if (text.length > 2048) return invalid;
  let supplied: string;
  try {
    supplied = new URL(text).origin;
  } catch {
    return invalid;
  }
  if (
    origin === labOrigins.dev &&
    (supplied === labOrigins.prod || supplied === "https://equipment.openjii.org")
  )
    return "This label belongs to the production Lab.";
  if (origin === labOrigins.prod && supplied === labOrigins.dev)
    return "This label belongs to the dev Lab.";
  return invalid;
}
