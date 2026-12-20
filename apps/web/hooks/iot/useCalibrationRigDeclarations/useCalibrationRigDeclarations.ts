import { orpc } from "@/lib/orpc";
import { useQueries } from "@tanstack/react-query";

import type { CalibrationRigDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { RigDeclarationRef } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

/**
 * The declared revisions a calibration's rig names, read through the calibration, so a bench of
 * another organization gets them too. A revision not loaded yet is simply absent.
 */
export function useCalibrationRigDeclarations(
  definitionId: string | null,
  refs: readonly RigDeclarationRef[],
): CalibrationRigDeclaration[] {
  return useQueries({
    queries: refs.map((ref) =>
      orpc.iot.getCalibrationRigDeclaration.queryOptions({
        input: {
          definitionId: definitionId ?? "",
          declarationId: ref.id,
          revision: ref.revision,
        },
        enabled: definitionId !== null,
      }),
    ),
    combine: (results) => results.flatMap((result) => (result.data ? [result.data] : [])),
  });
}
