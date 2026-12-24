import { useQuery } from "@tanstack/react-query";
import { calibrationOffer, offerQuery } from "~/features/calibration/domain/calibration-offer";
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
      input: offerQuery(family, firmware),
      enabled,
      meta: { suppressToast: true },
    }),
  );

  return { offer: calibrationOffer(definitions.data), error: definitions.error };
}
