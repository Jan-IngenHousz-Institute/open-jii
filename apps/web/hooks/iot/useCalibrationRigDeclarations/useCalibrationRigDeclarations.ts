import { orpc } from "@/lib/orpc";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";

import type { CalibrationRigDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { RigDeclarationRef } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

interface CalibrationRigDeclarations {
  /** A revision not loaded yet, or refused, is simply absent. */
  declarations: CalibrationRigDeclaration[];
  isLoading: boolean;
}

// Kept outside the hook so the combined result changes only when a query's result does.
function combine(results: UseQueryResult<CalibrationRigDeclaration>[]): CalibrationRigDeclarations {
  return {
    declarations: results.flatMap((result) => (result.data ? [result.data] : [])),
    isLoading: results.some((result) => result.isLoading),
  };
}

/**
 * The declared revisions a calibration's rig names, read through the calibration, so a bench of
 * another organization gets them too.
 */
export function useCalibrationRigDeclarations(
  definitionId: string | null,
  refs: readonly RigDeclarationRef[],
): CalibrationRigDeclarations {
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
    combine,
  });
}
