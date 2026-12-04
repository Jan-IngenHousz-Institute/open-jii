import { apiKeyClient } from "@better-auth/api-key/client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { WebAuthnAbortService } from "@simplewebauthn/browser";
import {
  emailOTPClient,
  inferAdditionalFields,
  inferOrgAdditionalFields,
  lastLoginMethodClient,
  organizationClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ac, roles } from "../access.ts";
import { getAuthRedirectUrl } from "../redirects.ts";
import type { auth } from "../server.ts";

const BACKEND_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020").replace(
  /\/+$/,
  "",
);
const baseURL = `${BACKEND_URL}/api/v1/auth`;
const basePath = new URL(baseURL).pathname;
const credentialPaths = new Set(["/sign-in/email-otp", "/passkey/verify-authentication"]);

function isSignedOAuthQuery(query: URLSearchParams) {
  return query.has("sig") && query.getAll("ba_param").includes("exp");
}

function getOAuthRequest() {
  if (typeof window === "undefined") return;
  const query = new URLSearchParams(window.location.search);
  return isSignedOAuthQuery(query) ? query : undefined;
}

function localizeConsentRedirect(destination: string, login: URL) {
  const locale = /^\/([a-z]{2}-[A-Z]{2})\/login\/?$/.exec(login.pathname)?.[1];
  if (!locale || !URL.canParse(destination, login)) return destination;

  const target = new URL(destination, login);
  if (
    target.origin !== login.origin ||
    target.pathname !== "/oauth/consent" ||
    !isSignedOAuthQuery(target.searchParams) ||
    target.searchParams.has("code") ||
    target.searchParams.has("error")
  ) {
    return destination;
  }

  target.pathname = `/${locale}${target.pathname}`;
  return target.href;
}

function isExpired(query: URLSearchParams) {
  const expiry = Number(query.get("exp"));
  return expiry > 0 && expiry * 1_000 <= Date.now();
}

export function hasExpiredOAuthRequest() {
  const query = getOAuthRequest();
  return query !== undefined && isExpired(query);
}

export function hasOAuthRequest() {
  return getOAuthRequest() !== undefined;
}

function sentOAuthRequest(body: unknown) {
  if (typeof body !== "string") return false;
  const parsed: unknown = JSON.parse(body);
  return (
    parsed !== null &&
    typeof parsed === "object" &&
    "oauth_query" in parsed &&
    typeof parsed.oauth_query === "string" &&
    parsed.oauth_query.length > 0
  );
}

const followedAppRedirects = new WeakSet<object>();

export function didFollowAppRedirect(data: unknown) {
  return typeof data === "object" && data !== null && followedAppRedirects.has(data);
}

const providerClient = oauthProviderClient();

export const authClient = createAuthClient({
  baseURL,
  disableDefaultFetchPlugins: true,
  fetchOptions: {
    onSuccess({ data: payload, request }) {
      if (typeof window === "undefined") return;
      const data: unknown = payload;
      const url = getAuthRedirectUrl(data);
      if (!url) return;
      try {
        const path = new URL(request.url).pathname.slice(basePath.length);
        const isCredentialResponse = credentialPaths.has(path);
        if (isCredentialResponse && !sentOAuthRequest(request.body)) return;
        window.location.href = isCredentialResponse
          ? localizeConsentRedirect(url, new URL(window.location.href))
          : url;
        if (isCredentialResponse && typeof data === "object" && data !== null) {
          followedAppRedirects.add(data);
        }
      } catch {
        return;
      }
    },
  },
  plugins: [
    inferAdditionalFields<typeof auth>(),
    emailOTPClient(),
    // `schema` carries the organization additionalFields (profile fields and
    // directory visibility) into the create/update body types; `ac`/`roles` make
    // `checkRolePermission` evaluate our matrix instead of Better Auth's defaults.
    organizationClient({
      teams: { enabled: true },
      schema: inferOrgAdditionalFields<typeof auth>(),
      ac,
      roles,
    }),
    apiKeyClient(),
    passkeyClient(),
    {
      ...providerClient,
      fetchPlugins: providerClient.fetchPlugins.map((plugin) => ({
        ...plugin,
        hooks: {
          ...plugin.hooks,
          async onRequest(context) {
            const path = new URL(context.url).pathname.slice(basePath.length);
            if (!credentialPaths.has(path) && path !== "/sign-in/social") return;
            const query = getOAuthRequest();
            if (query && !isExpired(query)) await plugin.hooks.onRequest(context);
          },
        },
      })),
    },
    lastLoginMethodClient(),
  ],
});

// Export useSession hook from Better Auth React
export const { useSession } = authClient;

/** Cancel an active WebAuthn ceremony before client-side navigation changes context. */
export function cancelPasskeyCeremony() {
  WebAuthnAbortService.cancelCeremony();
}

export type AuthClient = typeof authClient;
