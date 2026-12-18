import type { ORPCModuleConfig } from "@orpc/nest";
import { getDynamicPathParams, getOpenAPIMeta } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";

import { userContract } from "@repo/api/domains/user/user.contract";
import { openAPIErrorStatuses } from "@repo/api/shared/openapi-status";

export function errorStatus(error: { code: unknown }): number {
  if ("status" in error && typeof error.status === "number") return error.status;
  const statuses: Readonly<Record<string, number>> = openAPIErrorStatuses;
  return typeof error.code === "string" && Object.hasOwn(statuses, error.code)
    ? statuses[error.code]
    : 500;
}

function isBodyObject(body: unknown): boolean {
  if (body === null || typeof body !== "object") return false;
  if (body instanceof URLSearchParams || body instanceof FormData) return true;
  const prototype: unknown = Object.getPrototypeOf(body);
  return prototype === null || prototype === Object.prototype;
}

const markSeenPath = getOpenAPIMeta(userContract.markWhatsNewSeen)?.path;

// Installed 1.15 clients require a status in the error body. Retain the AppError
// status even when several HTTP errors share one oRPC code.
export const legacyOpenAPI: ORPCModuleConfig = {
  errorStatuses: openAPIErrorStatuses,
  errorResponseBodyEncoder: (error) => ({ ...error.toJSON(), status: errorStatus(error) }),
  interceptors: [
    async (options) => {
      const { procedure, request } = options;
      if (request.method === "GET" || request.method === "HEAD") return options.next();
      const route = getOpenAPIMeta(procedure);
      const mergeParams =
        route?.inputStructure !== "detailed" &&
        ((route?.path && getDynamicPathParams(route.path)) ??
          (route?.prefix && getDynamicPathParams(route.prefix)));
      const { headers, resolveBody } = request;
      // 1.15 parsed headerless JSON. Beta.55 treats it as a file, then
      // silently discards non-object bodies when merging compact path params.
      const legacyJson =
        !headers["content-type"] &&
        !headers["standard-server"] &&
        (headers["transfer-encoding"] !== undefined || Number(headers["content-length"]) > 0);
      // 1.15 supplied {} for a bodyless mark-seen POST. Leave explicit null and other routes alone.
      const markSeen =
        request.method === "POST" && markSeenPath !== undefined && route?.path === markSeenPath;
      if (!mergeParams && !legacyJson && !markSeen) return options.next();
      request.resolveBody = async (hint) => {
        const body = await resolveBody(hint ?? (legacyJson ? "json" : undefined));
        if (markSeen && body === undefined) return {};
        if (mergeParams && body !== undefined && !isBodyObject(body)) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Expected an object alongside path parameters",
          });
        }
        return body;
      };
      return options.next();
    },
  ],
  routingInterceptors: [
    async (options) => {
      const result = await options.next();
      if (result.matched && result.response.status >= 400) {
        const { body } = result.response;
        if (
          body &&
          typeof body === "object" &&
          "status" in body &&
          typeof body.status === "number"
        ) {
          result.response.status = body.status;
        }
      }
      return result;
    },
  ],
};
