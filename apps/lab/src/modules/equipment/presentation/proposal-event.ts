// History payloads are JSON. Never expose a nested record in a scalar field.
export function eventValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return value.toString();
  return "unavailable";
}

export function returnDateExtension(before: unknown, after: unknown, reason: unknown): string {
  const previous = before === null ? "no return date" : eventValue(before);
  return `Return date extended from ${previous} to ${eventValue(after)}: ${eventValue(reason)}`;
}
