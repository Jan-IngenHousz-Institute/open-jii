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
import type { auth } from "../server.ts";

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

function getOAuthRequest() {
  if (typeof window === "undefined") return;
  const query = new URLSearchParams(window.location.search);
  return query.has("sig") && query.getAll("ba_param").includes("exp") ? query : undefined;
}

function isExpired(query: URLSearchParams) {
  const expiry = Number(query.get("exp"));
  return expiry > 0 && expiry * 1_000 <= Date.now();
}

export function hasExpiredOAuthRequest() {
  const query = getOAuthRequest();
  return query !== undefined && isExpired(query);
}

const providerClient = oauthProviderClient();

export const authClient = createAuthClient({
  baseURL: `${BACKEND_URL}/api/v1/auth`,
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
