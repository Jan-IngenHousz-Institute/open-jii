import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  zPublicMetricsResponse,
  zResourceMetricsQuery,
  zResourceMetricsResponse,
  zScopedMetricsQuery,
  zScopedMetricsResponse,
} from "./metrics.schema.ts";

export const metricsContract = {
  getPublicMetrics: oc
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/public", successStatus: 200 }))
    .output(zPublicMetricsResponse),

  getScopedMetrics: oc
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/scoped", successStatus: 200 }))
    .input(zScopedMetricsQuery)
    .output(zScopedMetricsResponse),

  getResourceMetrics: oc
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/resource-metrics", successStatus: 200 }))
    .input(zResourceMetricsQuery)
    .output(zResourceMetricsResponse),
};
