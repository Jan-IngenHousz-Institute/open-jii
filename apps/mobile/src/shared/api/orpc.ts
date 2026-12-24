import { createORPCClient } from "@orpc/client";
import type { ClientContext } from "@orpc/client";
import type { RouterContractClient } from "@orpc/contract";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { createRouterUtils } from "@orpc/tanstack-query";
import { getEnvVar } from "~/shared/stores/environment-store";

import { contract } from "@repo/api/contract";
import { decodeOpenAPIError, rejectOpenAPIRedirect } from "@repo/api/shared/openapi-error";

import { orpcFetch } from "./orpc-fetch";

interface RequestContext extends ClientContext {
  /** How long to wait for a call the server may take longer over than the general limit. */
  timeoutMs?: number;
}

const link = new OpenAPILink<RequestContext>(contract, {
  errorResponseBodyDecoder: decodeOpenAPIError,
  origin: () => getEnvVar("BACKEND_URI"),
  // Some native fetch implementations handle redirects internally. Check any 3xx they expose.
  fetch: (url, init, { context }) =>
    orpcFetch(new Request(url, init), init, context.timeoutMs).then(rejectOpenAPIRedirect),
});

/** Plain oRPC client for use outside of React components. */
export const orpcClient: RouterContractClient<typeof contract, RequestContext> =
  createORPCClient(link);

/** TanStack Query utilities (`orpc.<domain>.<endpoint>.queryOptions(...)`). */
export const orpc = createRouterUtils(orpcClient);
