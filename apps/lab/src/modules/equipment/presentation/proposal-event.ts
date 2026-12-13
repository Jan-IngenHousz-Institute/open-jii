// History payloads are JSON. Never expose a nested record in a scalar field.
export function eventValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return value.toString();
  return "unavailable";
}
