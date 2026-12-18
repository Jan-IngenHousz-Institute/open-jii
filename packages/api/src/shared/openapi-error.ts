import { ORPCError, createORPCErrorFromJson, isORPCErrorJson, ResponseError } from "@orpc/client";
import type { OpenAPILinkOptions } from "@orpc/openapi/fetch";

// The OpenAPI codec treats 3xx as success. A manual redirect can otherwise
// reach SSR as a non-serializable stream, or look like a completed mutation.
export function rejectOpenAPIRedirect(response: Response): Response {
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    void response.body?.cancel().catch(() => undefined);
    throw new TypeError("Unexpected redirect from the API");
  }
  return response;
}

// Installed Android clients still need status in the body. v2 takes it from
// HTTP and rejects extra fields, so only strip a matching legacy status.
export const decodeOpenAPIError: NonNullable<
  OpenAPILinkOptions<Record<string, never>>["errorResponseBodyDecoder"]
> = (body, response, defaultError) => {
  const { status, headers } = response;
  if (typeof body === "object" && body !== null && "status" in body) {
    const { status: reported, ...error } = body;
    if (reported === status && isORPCErrorJson(error)) {
      const cause = new ResponseError({ response: { status, headers, body } });
      return Object.assign(createORPCErrorFromJson(error, { cause }), {
        status,
      });
    }
  }
  // Keep status available to offline, retry and access checks on both clients.
  return Object.assign(defaultError(), { status });
};

function hasStatus(error: Error): error is Error & { status: number } {
  return "status" in error && typeof error.status === "number";
}

/** HTTP errors from the OpenAPI link, including responses from guards and gateways. */
export function getOpenAPIError(error: unknown) {
  if ((error instanceof ORPCError || error instanceof ResponseError) && hasStatus(error)) {
    return error;
  }
}
