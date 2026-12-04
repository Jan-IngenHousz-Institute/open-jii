const INTEGER_MAX = new Map([
  ["TINYINT", 127],
  ["SMALLINT", 32767],
  ["INT", 2147483647],
  ["BIGINT", Number.MAX_SAFE_INTEGER],
  ["LONG", Number.MAX_SAFE_INTEGER],
]);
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
  const decimal = filterDecimalType(type);
  const singlePrecision = isSinglePrecisionFilterType(type);
  const token = parseNumericFilterToken(input, decimal !== undefined || singlePrecision);
  if (token.kind !== "number") return token;

  const integerMax = INTEGER_MAX.get(type);
  const { value } = token;
  const digits = token.mantissa.replace(/^-/, "").length;
  const wholeDigits = value === 0 ? 0 : Math.max(0, digits - token.scale);
  if (
    (integerMax !== undefined &&
      (!Number.isSafeInteger(value) || value > integerMax || value < -integerMax - 1)) ||
    (decimal && (token.scale > decimal.scale || wholeDigits > decimal.precision - decimal.scale)) ||
    (singlePrecision && !fitsFloat(value))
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

function parseNumericFilterToken(token: string | number, capSignificantDigits: boolean) {
  const text = String(token).trim();
  const parts = decimalParts(text);
  const value = Number(text);
  if (!parts || !Number.isFinite(value)) return { kind: "notNumber" } as const;
  if (parts.digits.length === 0) {
    return { kind: "number", value: 0, mantissa: "0", scale: 0 } as const;
  }

  const roundTrip = decimalParts(String(value));
  if (
    (capSignificantDigits && parts.digits.length > 15) ||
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
