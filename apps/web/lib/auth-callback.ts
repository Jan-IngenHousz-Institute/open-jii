import { env } from "~/env";

import { hasExpiredOAuthRequest } from "@repo/auth/client";
import { resolveAuthCallback } from "@repo/auth/redirects";

export function getAuthCallback(callbackUrl: string | undefined): string {
  return resolveAuthCallback(callbackUrl, {
    baseUrl: env.NEXT_PUBLIC_BASE_URL,
    environment: env.NEXT_PUBLIC_ENVIRONMENT,
  });
}

export function getExpiredOAuthReturn(locale: string) {
  return hasExpiredOAuthRequest() ? `/${locale}/oauth/consent?expired=1` : undefined;
}
