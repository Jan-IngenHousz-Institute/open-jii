import { createORPCClient } from "@orpc/client";
import type { RouterContractClient } from "@orpc/contract";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { createRouterUtils } from "@orpc/tanstack-query";

import { healthContract } from "@repo/api/domains/health/health.contract";
import { decodeOpenAPIError, rejectOpenAPIRedirect } from "@repo/api/shared/openapi-error";

const link = new OpenAPILink(healthContract, {
  errorResponseBodyDecoder: decodeOpenAPIError,
  fetch: (url, init) => fetch(url, { ...init, redirect: "manual" }).then(rejectOpenAPIRedirect),
  origin: "http://localhost:3020",
});

const healthClient: RouterContractClient<typeof healthContract> = createORPCClient(link);

export const orpcHealth = createRouterUtils(healthClient);
