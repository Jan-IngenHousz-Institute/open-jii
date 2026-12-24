import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

export const useUpdateBenchInstrumentDeclaration = (options?: {
  onSuccess?: (declaration: BenchInstrumentDeclaration) => void;
}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.updateBenchInstrumentDeclaration.mutationOptions({
      onSuccess: async (declaration) => {
        await queryClient.invalidateQueries({
          queryKey: orpc.iot.listMyBenchInstrumentDeclarations.key(),
        });
        options?.onSuccess?.(declaration);
      },
    }),
  );
};
