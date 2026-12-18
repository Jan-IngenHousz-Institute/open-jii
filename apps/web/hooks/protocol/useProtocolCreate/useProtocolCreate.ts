import { listQueryKeys } from "@/hooks/list-query-keys";
import { orpc } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

export type UseProtocolCreateOptions = Pick<
  ReturnType<typeof orpc.protocols.createProtocol.mutationOptions>,
  "onSuccess" | "onError" | "onSettled"
>;

export const useProtocolCreate = (options: UseProtocolCreateOptions = {}) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  return useMutation(
    orpc.protocols.createProtocol.mutationOptions({
      onSuccess: (...args) => {
        options.onSuccess?.(...args);
      },
      onError: (...args) => {
        const [error] = args;
        const contractError = getOpenAPIError(error);

        if (!contractError) {
          toast({ description: t("common.errors.serverError"), variant: "destructive" });
          return;
        }

        switch (contractError.status) {
          case 400:
            toast({
              description: parseApiError(error)?.message ?? t("protocols.createError"),
              variant: "destructive",
            });
            break;
          case 409:
            toast({ description: t("protocols.nameAlreadyExists"), variant: "destructive" });
            break;
          default:
            toast({ description: t("protocols.createError"), variant: "destructive" });
            break;
        }

        options.onError?.(...args);
      },
      onSettled: async (...args) => {
        for (const queryKey of listQueryKeys.protocols()) {
          await queryClient.invalidateQueries({ queryKey });
        }
        options.onSettled?.(...args);
      },
    }),
  );
};
