import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { and, db, eq, oauthConsents } from "@repo/database";

import {
  agentWritesEnabled,
  validApiScopes,
  withoutWrites,
  defaultOAuthScopes,
  localAppMetadata,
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

// Every app that uses openJII's own metadata has the same client ID, so a stored approval
// may belong to another app. Ask the user each time.
export function withSharedAppConsent(parameters: object) {
  if (!("client_id" in parameters) || parameters.client_id !== localAppMetadata.client_id) {
    return parameters;
  }
  const prompts =
    "prompt" in parameters && typeof parameters.prompt === "string"
      ? parameters.prompt.split(/\s+/).filter(Boolean)
      : [];
  if (prompts.includes("none")) {
    throw new APIError("BAD_REQUEST", {
      error: "consent_required",
      error_description: "This app needs the user's approval each time it connects.",
    });
  }
  if (prompts.includes("consent")) return parameters;
  return { ...parameters, prompt: [...prompts, "consent"].join(" ") };
}

export function oauthAuthorizationScopes() {
  return {
    id: "openjii-oauth-authorization-scopes",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
          handler: createAuthMiddleware(async (ctx) => {
            const requested = authorizationParameters(ctx);
            const error = unsupportedParameter(ctx);
            if (error) {
              throw new APIError("BAD_REQUEST", {
                error: "invalid_request",
                error_description: error,
              });
            }
            const params = withSharedAppConsent(requested);
            const defaults = defaultScopeContext({
              method: ctx.method,
              query: params,
              body: params,
            });
            if (defaults) return { context: defaults };
            const unchangedScope =
              params === requested
                ? undefined
                : { context: ctx.method === "POST" ? { body: params } : { query: params } };
            if (!("scope" in params) || typeof params.scope !== "string") return unchangedScope;
            const scopes = params.scope.split(/\s+/);

            const withScope = (scope: string) => {
              const parameters = { ...params, scope };
              return {
                context: ctx.method === "POST" ? { body: parameters } : { query: parameters },
              };
            };
            // Let the provider validate the redirect URI before it reports invalid_scope.
            if (!validApiScopes(scopes)) return withScope("openjii:invalid_api_scope");
            if (!scopes.includes(MCP_SCOPES.write)) return unchangedScope;
            const readOnly = withoutWrites(scopes).join(" ");
            if (!agentWritesEnabled) return withScope(readOnly);
            if (
              "prompt" in params &&
              typeof params.prompt === "string" &&
              params.prompt.split(" ").includes("consent")
            )
              return unchangedScope;
            if (!("client_id" in params) || typeof params.client_id !== "string") return;
            const session = await getSessionFromCtx(ctx);
            if (!session) return;
            const existing = await db
              .select({ declined: oauthConsents.writeDeclined })
              .from(oauthConsents)
              .where(
                and(
                  eq(oauthConsents.userId, session.user.id),
                  eq(oauthConsents.clientId, params.client_id),
                ),
              );
            if (existing.some(({ declined }) => declined)) return withScope(readOnly);
          }),
        },
        {
          matcher: (ctx) => !agentWritesEnabled && ctx.path === "/oauth2/token",
          handler: createAuthMiddleware((ctx) => {
            const body = z
              .object({ grant_type: z.literal("refresh_token"), scope: z.string() })
              .passthrough()
              .safeParse(ctx.body).data;
            const scopes = body?.scope.split(" ") ?? [];
            const narrow =
              body && scopes.includes(MCP_SCOPES.write) && scopes.includes(MCP_SCOPES.read);
            return Promise.resolve(
              narrow
                ? {
                    context: {
                      body: {
                        ...body,
                        scope: withoutWrites(scopes).join(" "),
                      },
                    },
                  }
                : undefined,
            );
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
