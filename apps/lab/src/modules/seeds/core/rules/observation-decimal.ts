import { SeedError } from "../models/seed-error.ts";

export const observationDecimalScale = 10_000_000_000n;

export function observationDecimal(value: string) {
  if (!/^-?(?:0|[1-9]\d{0,19})(?:\.\d{1,10})?$/.test(value))
    throw new SeedError("Use a decimal with at most 20 integer and 10 fractional digits");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return (
    (BigInt(whole) * observationDecimalScale + BigInt(fraction.padEnd(10, "0"))) *
    (negative ? -1n : 1n)
  );
}

export function formatObservationDecimal(value: bigint) {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const fraction = String(absolute % observationDecimalScale)
    .padStart(10, "0")
    .replace(/0+$/, "");
  return `${sign}${absolute / observationDecimalScale}${fraction ? `.${fraction}` : ""}`;
}
