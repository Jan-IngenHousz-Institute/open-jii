import { createORPCClient } from "@orpc/client";
import type { RouterContractClient } from "@orpc/contract";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { createRouterUtils } from "@orpc/tanstack-query";
import { env } from "~/env";

import type { contract } from "@repo/api/contract";
import { contractRoutes } from "@repo/api/contract-routes";
import { decodeOpenAPIError, rejectOpenAPIRedirect } from "@repo/api/shared/openapi-error";

// Routes only: the full contract would ship zod and every schema to every page.
const link = new OpenAPILink(contractRoutes, {
  errorResponseBodyDecoder: decodeOpenAPIError,
  origin: env.NEXT_PUBLIC_API_URL,
  // The browser manages the session cookie.
  fetch: (url, init) =>
    fetch(url, { ...init, credentials: "include", redirect: "manual" }).then(rejectOpenAPIRedirect),
});

/** Plain oRPC client for use outside of React components. */
export const orpcClient: RouterContractClient<typeof contract> = createORPCClient(link);

/** TanStack Query utilities (`orpc.<domain>.<endpoint>.queryOptions/mutationOptions(...)`). */
export const orpc = createRouterUtils(orpcClient);

/** The query utilities' shape, the same whichever client they wrap, so a query is built once. */
export type QueryUtils = typeof orpc;
