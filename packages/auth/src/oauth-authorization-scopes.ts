import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import { defaultOAuthScopes } from "./mcp.ts";

const defaultScope = defaultOAuthScopes.join(" ");

interface AuthorizationRequest {
  method: string;
  query?: unknown;
  body?: unknown;
}

export function defaultScopeContext({ method, query, body }: AuthorizationRequest) {
  const isForm = method === "POST";
  const source = isForm ? body : query;
  const parameters = source && typeof source === "object" ? source : {};
  const needsDefaults =
    !("scope" in parameters) ||
    (typeof parameters.scope === "string" && parameters.scope.trim() === "");
  if (!needsDefaults) return undefined;
  const withDefaults = { ...parameters, scope: defaultScope };
  return isForm ? { body: withDefaults } : { query: withDefaults };
}

export function oauthAuthorizationScopes() {
  return {
    id: "openjii-oauth-authorization-scopes",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
          handler: createAuthMiddleware((ctx) => {
            const context = defaultScopeContext(ctx);
            return Promise.resolve(context ? { context } : undefined);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
