const DECIMAL = /^[+-]?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i;

function decimalParts(text: string) {
  const match = DECIMAL.exec(text);
  if (!match) return undefined;

  const [, whole = "", afterWhole = "", afterDot = "", exponent = "0"] = match;
  const fraction = afterWhole + afterDot;
  const digits = (whole + fraction).replace(/^0+/, "");
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  return {
    digits: digits.slice(0, end),
    scale: fraction.length - (digits.length - end) - Number(exponent),
  };
}

export function parseNumericFilterToken(token: string | number) {
  const text = String(token).trim();
  const parts = decimalParts(text);
  const value = Number(text);
  if (!parts || !Number.isFinite(value)) return { kind: "notNumber" } as const;
  if (parts.digits.length === 0) {
    return { kind: "number", value: 0, mantissa: "0", scale: 0 } as const;
  }

  const roundTrip = decimalParts(String(value));
  if (
    parts.digits.length > 15 ||
    (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
    roundTrip?.digits !== parts.digits ||
    roundTrip.scale !== parts.scale
  ) {
    return { kind: "precision" } as const;
  }

  const scale = Math.max(0, parts.scale);
  const magnitude = parts.digits + "0".repeat(Math.max(0, -parts.scale));
  const mantissa = value < 0 ? `-${magnitude}` : magnitude;
  return { kind: "number", value, mantissa, scale } as const;
}
