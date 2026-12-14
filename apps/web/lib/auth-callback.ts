import { env } from "~/env";

import { hasExpiredOAuthRequest } from "@repo/auth/client";
import { resolveAuthCallback } from "@repo/auth/redirects";

import { hasOAuthRequestInUrl } from "./oauth-request-url";

export function getAuthCallback(callbackUrl: string | undefined): string {
  return resolveAuthCallback(callbackUrl, {
    baseUrl: env.NEXT_PUBLIC_BASE_URL,
    environment: env.NEXT_PUBLIC_ENVIRONMENT,
  });
}

export function getExpiredOAuthReturn(locale: string) {
  return hasExpiredOAuthRequest() ? `/${locale}/oauth/consent?expired=1` : undefined;
}

export function navigateFromAuth(destination: string, router: { push: (href: string) => void }) {
  const current = new URL(window.location.href);
  if (hasOAuthRequestInUrl(current) && !hasOAuthRequestInUrl(new URL(destination, current))) {
    window.location.assign(destination);
    return;
  }
  router.push(destination);
}
