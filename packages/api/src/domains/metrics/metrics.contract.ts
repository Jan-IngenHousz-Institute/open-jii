import { openapi } from "@orpc/openapi";

import { basicRead } from "../../shared/basic-read.ts";
import { excludedFromBasicReads } from "../../shared/disclosure.ts";
import {
  zPublicMetricsResponse,
  zResourceMetricsQuery,
  zResourceMetricsResponse,
  zScopedMetricsQuery,
  zScopedMetricsResponse,
} from "./metrics.schema.ts";

export const metricsContract = {
  getPublicMetrics: excludedFromBasicReads("infrastructure")
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/public", successStatus: 200 }))
    .output(zPublicMetricsResponse),

  getScopedMetrics: basicRead(
    "Read measurement activity for your own work with scope mine, or choose organization or experiment and supply the matching ID.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/scoped", successStatus: 200 }))
    .input(zScopedMetricsQuery)
    .output(zScopedMetricsResponse),

  getResourceMetrics: basicRead(
    "Compare daily measurement activity and the busiest resource for one kind of resource, such as a protocol or workbook.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/metrics/resource-metrics", successStatus: 200 }))
    .input(zResourceMetricsQuery)
    .output(zResourceMetricsResponse),
};
