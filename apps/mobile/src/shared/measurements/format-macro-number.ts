/** A number holds 15 decimal digits for certain. What follows is noise, as in 21.900000000000002. */
const RELIABLE_DIGITS = 15;

/** A number of a macro as text on the screen. Never for what is stored, exported or uploaded. */
export function formatMacroNumber(value: number): string {
  return String(Number.isInteger(value) ? value : Number(value.toPrecision(RELIABLE_DIGITS)));
}
