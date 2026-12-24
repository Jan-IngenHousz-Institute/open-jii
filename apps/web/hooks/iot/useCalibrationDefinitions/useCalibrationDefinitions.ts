import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

export const useCalibrationDefinitions = (
  family: CalibrationFamily | undefined,
  options?: { enabled?: boolean; releasedOnly?: boolean },
) =>
  useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      // A placeholder keeps the input typed; the query is held until the family is known.
      // The filter travels in a query string, so it is the text the contract reads.
      input: {
        family: family ?? "minipar",
        ...(options?.releasedOnly ? { released: "true" } : {}),
      },
      enabled: (options?.enabled ?? true) && family !== undefined,
    }),
  );
