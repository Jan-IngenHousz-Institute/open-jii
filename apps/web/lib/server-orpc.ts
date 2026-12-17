import { createORPCClient } from "@orpc/client";
import type { RouterContractClient } from "@orpc/contract";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { cookies } from "next/headers";
import { env } from "~/env";

import { contract } from "@repo/api/contract";
import { decodeOpenAPIError, rejectOpenAPIRedirect } from "@repo/api/shared/openapi-error";

/** A client that sends exactly this `Cookie` header, or none when it is empty. */
export function createOrpcClientWithCookie(
  cookieHeader: string,
  { prefetch = false }: { prefetch?: boolean } = {},
): RouterContractClient<typeof contract> {
  const link = new OpenAPILink(contract, {
    errorResponseBodyDecoder: decodeOpenAPIError,
    fetch: (url, init) => {
      // Next only sees init.signal when deciding whether GETs can share a response.
      // PrefetchedQueries races a timer but never cancels its own TanStack reads.
      const signal = prefetch && init.method === "GET" ? undefined : init.signal;
      return fetch(url, { ...init, signal, redirect: "manual" }).then(rejectOpenAPIRedirect);
    },
    origin: env.NEXT_PUBLIC_API_URL,
    headers: () => (cookieHeader ? { cookie: cookieHeader } : {}),
  });
  return createORPCClient(link);
}

/**
 * Server-only oRPC client that forwards the incoming request's `Cookie` header
 * so Server Component metadata fetches run under the caller's own session.
 *
 * The browser client in `lib/orpc.ts` relies on `credentials: "include"`, which
 * is a no-op in Node: there is no cookie jar, so a Server Component call would
 * be unauthenticated. Here the cookie is copied explicitly and only for the
 * duration of the request. Importing `next/headers` also keeps this module out
 * of client bundles, so the authenticated path can never leak to the browser.
 */
export async function createServerOrpcClient(options?: {
  prefetch?: boolean;
}): Promise<RouterContractClient<typeof contract>> {
  return createOrpcClientWithCookie((await cookies()).toString(), options);
}

/**
 * A client that carries no session at all. For data that goes into a page every
 * visitor shares: it never reads the request, so the page can be cached.
 */
export function createAnonymousServerOrpcClient(): RouterContractClient<typeof contract> {
  return createOrpcClientWithCookie("");
}
