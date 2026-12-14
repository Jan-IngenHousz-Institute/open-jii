import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";

import {
  agentWritesEnabled,
  defaultOAuthScopes,
  MCP_SCOPES,
  oauthSupportedPrompts,
} from "./mcp.ts";

const defaultScope = defaultOAuthScopes.join(" ");

interface AuthorizationRequest {
  method: string;
  query?: unknown;
  body?: unknown;
}

function authorizationParameters({ method, query, body }: AuthorizationRequest) {
  const source = method === "POST" ? body : query;
  return source && typeof source === "object" ? source : {};
}

export function defaultScopeContext(request: AuthorizationRequest) {
  const parameters = authorizationParameters(request);
  const needsDefaults =
    !("scope" in parameters) ||
    (typeof parameters.scope === "string" && parameters.scope.trim() === "");
  if (!needsDefaults) return undefined;
  const withDefaults = { ...parameters, scope: defaultScope };
  return request.method === "POST" ? { body: withDefaults } : { query: withDefaults };
}

function unsupportedParameter(request: AuthorizationRequest) {
  const parameters = authorizationParameters(request);
  if ("claims" in parameters) return "Explicit claims are not supported. Request scopes instead.";
  if (
    "prompt" in parameters &&
    typeof parameters.prompt === "string" &&
    parameters.prompt.split(/\s+/).some((prompt) => !oauthSupportedPrompts.includes(prompt))
  ) {
    return "The requested prompt is not supported.";
  }
}

export function oauthAuthorizationScopes() {
  return {
    id: "openjii-oauth-authorization-scopes",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
          handler: createAuthMiddleware((ctx) => {
            const params = authorizationParameters(ctx);
            if ("scope" in params && typeof params.scope === "string") {
              const scopes = params.scope.split(/\s+/);
              if (
                scopes.includes(MCP_SCOPES.write) &&
                (!agentWritesEnabled || !scopes.includes(MCP_SCOPES.read))
              ) {
                throw new APIError("BAD_REQUEST", { error: "invalid_scope" });
              }
            }
            const error = unsupportedParameter(ctx);
            if (error) {
              throw new APIError("BAD_REQUEST", {
                error: "invalid_request",
                error_description: error,
              });
            }
            const context = defaultScopeContext(ctx);
            return Promise.resolve(context ? { context } : undefined);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
