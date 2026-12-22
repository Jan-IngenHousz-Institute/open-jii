import { useQueries, useQuery } from "@tanstack/react-query";
import { calibrationOffer } from "~/features/calibration/domain/calibration-offer";
import type { VersionAnswer } from "~/features/calibration/domain/calibration-offer";
import { orpc } from "~/shared/api/orpc";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

/**
 * The calibrations the phone may run on a sensor: the family's released ones the operator can
 * open, each at the released version whose range holds the firmware the sensor reported. A new
 * release shows here as soon as the server has it, with no app release.
 */
export function useCalibrationOffer(
  family: CalibrationFamily,
  firmware: string | undefined,
  enabled: boolean,
) {
  const definitions = useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      // The filter travels in a query string, so it is the text the contract reads.
      input: { family, released: "true" },
      enabled,
      meta: { suppressToast: true },
    }),
  );

  const versions = useQueries({
    queries: (definitions.data ?? []).map((definition) =>
      orpc.iot.getCalibrationVersionForFirmware.queryOptions({
        input: { definitionId: definition.id, ...(firmware === undefined ? {} : { firmware }) },
        enabled,
        retry: false,
        meta: { suppressToast: true },
      }),
    ),
  });

  const answers = new Map<string, VersionAnswer>(
    (definitions.data ?? []).map((definition, index): [string, VersionAnswer] => {
      const version = versions[index];
      if (version.data !== undefined) {
        return [definition.id, { kind: "fits", version: version.data }];
      }
      return [
        definition.id,
        version.isError ? { kind: "refused", error: version.error } : { kind: "pending" },
      ];
    }),
  );

  return {
    offer: calibrationOffer(definitions.data ?? [], answers),
    isLoading: definitions.isLoading,
    error: definitions.error,
  };
}
