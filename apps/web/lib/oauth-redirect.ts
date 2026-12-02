import { hasOAuthRequest } from "@repo/auth/client";
import { getAuthRedirectUrl } from "@repo/auth/redirects";

export function isOAuthRedirect(data: unknown) {
  return hasOAuthRequest() && getAuthRedirectUrl(data) !== undefined;
}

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
