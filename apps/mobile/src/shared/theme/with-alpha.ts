/** A theme color (`#rrggbb`) with an opacity between 0 and 1. */
export function withAlpha(color: string, alpha: number): string {
  const channel = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${color}${channel.toString(16).padStart(2, "0")}`;
}
