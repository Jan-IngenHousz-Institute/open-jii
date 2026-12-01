const INTEGER_TYPES = new Set(["TINYINT", "SMALLINT", "INT", "BIGINT", "LONG"]);
const DECIMAL_TYPE = /^(?:DECIMAL|NUMERIC)(?:\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\))?$/;

export function filterDecimalType(type: string) {
  const match = DECIMAL_TYPE.exec(type);
  if (!match) return undefined;
  const [, precision = "10", scale = "0"] = match;
  return { precision: Number(precision), scale: Number(scale) };
}

export function isSinglePrecisionFilterType(type: string): boolean {
  return type === "FLOAT" || type === "REAL";
}

function fitsFloat(value: number): boolean {
  const float = Math.fround(value);
  if (!Number.isFinite(float) || (float === 0 && value !== 0)) return false;
  if (float === value) return true;

  // Accept the shortest decimal that round-trips to the float, such as 0.1.
  for (let digits = 1; digits <= 9; digits++) {
    const rounded = Number(float.toPrecision(digits));
    if (Math.fround(rounded) === float) return rounded === value;
  }
  return false;
}

export function parseNumericExclusionToken(input: string | number, type: string) {
  const token = parseNumericFilterToken(input);
  if (token.kind !== "number") return token;

  const decimal = filterDecimalType(type);
  const digits = token.mantissa.replace(/^-/, "").length;
  const wholeDigits = token.value === 0 ? 0 : Math.max(0, digits - token.scale);
  if (
    (INTEGER_TYPES.has(type) && token.scale !== 0) ||
    (decimal && (token.scale > decimal.scale || wholeDigits > decimal.precision - decimal.scale)) ||
    (isSinglePrecisionFilterType(type) && !fitsFloat(token.value))
  ) {
    return { kind: "precision" } as const;
  }
  return token;
}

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
