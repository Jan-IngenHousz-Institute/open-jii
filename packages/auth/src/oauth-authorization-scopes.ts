import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import { defaultOAuthScopes } from "./mcp.ts";

export function oauthAuthorizationScopes() {
  const scope = defaultOAuthScopes.join(" ");
  return {
    id: "openjii-oauth-authorization-scopes",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
          handler: createAuthMiddleware((ctx) => {
            const isForm = ctx.method === "POST";
            const source: unknown = isForm ? ctx.body : ctx.query;
            const parameters = source && typeof source === "object" ? source : {};
            const needsDefaults =
              !("scope" in parameters) ||
              (typeof parameters.scope === "string" && parameters.scope.trim() === "");
            const withDefaults = { ...parameters, scope };
            return Promise.resolve(
              needsDefaults
                ? { context: isForm ? { body: withDefaults } : { query: withDefaults } }
                : undefined,
            );
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
