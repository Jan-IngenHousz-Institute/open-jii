import { hasOAuthRequest } from "@repo/auth/client";

export function getOAuthErrorReturn(locale: string, error: unknown) {
  if (
    hasOAuthRequest() &&
    typeof error === "object" &&
    error !== null &&
    "error" in error &&
    error.error === "invalid_signature"
  ) {
    return `/${locale}/oauth/consent?invalid=1`;
  }
}
