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
    oauthProviderClient(),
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
