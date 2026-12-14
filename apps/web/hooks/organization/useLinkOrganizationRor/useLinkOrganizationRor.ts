"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { storeRorWrite } from "@/hooks/organization/organization-ror-cache";
import { isRorUnavailable } from "@/hooks/ror/ror-error";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** Links an organization to a ROR record and fills the named fields. Owns its failure toast. */
export function useLinkOrganizationRor() {
  const queryClient = useQueryClient();
  const { userId } = usePrincipal();
  const { t } = useTranslation();

  return useMutation(
    orpc.organizations.linkOrganizationRor.mutationOptions({
      onSuccess: (profile) => storeRorWrite(queryClient, userId, profile),
      onError: (error) => {
        toast({
          description: isRorUnavailable(error)
            ? t("organizations.ror.linkUnreachable")
            : t("organizations.ror.linkFailed"),
          variant: "destructive",
        });
      },
    }),
  );
}
