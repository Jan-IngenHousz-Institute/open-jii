import type { BetterAuthOptions } from "better-auth";

// Auth errors may contain request headers, provider responses or driver errors.
// Accept the library's logger interface, but never serialize any of its data.
export const authLogger = {
  log(level: string, _message: unknown, ..._args: unknown[]) {
    if (level === "error" || level === "warn") console.error("Authentication failure");
  },
} satisfies NonNullable<BetterAuthOptions["logger"]>;

export function logOpenjiiFailure() {
  console.error("openjii_check_unavailable");
}
