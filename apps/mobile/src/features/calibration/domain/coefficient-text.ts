/** Six significant digits, as the firmware's console takes them; an array lists every entry. */
export function coefficientText(value: number | number[]): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => coefficientText(entry)).join(", ")}]`;
  }
  return Number(value.toPrecision(6)).toString();
}
