import { lists, orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * Hook to add compatible protocols to a macro
 * @param macroId The macro ID (used for cache invalidation)
 */
export const useAddCompatibleProtocol = (macroId: string) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.macros.addCompatibleProtocols.mutationOptions({
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.macros.listCompatibleProtocols.queryKey({ input: { id: macroId } }),
          }),
          queryClient.invalidateQueries({ queryKey: lists.protocols.listProtocols.key() }),
          queryClient.invalidateQueries({ queryKey: lists.macros.listMacros.key() }),
        ]);
      },
    }),
  );
};
