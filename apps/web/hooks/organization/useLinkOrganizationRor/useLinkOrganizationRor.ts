"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { storeRorWrite } from "@/hooks/organization/organization-ror-cache";
import { isRorRecordChanged, isRorUnavailable } from "@/hooks/organization/ror-error";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/**
 * Links an organization to a ROR record and fills the named fields. Owns its failure toast,
 * except for a changed record, which the dialog shows in place.
 */
export function useLinkOrganizationRor() {
  const queryClient = useQueryClient();
  const { userId } = usePrincipal();
  const { t } = useTranslation();

  return useMutation(
    orpc.organizations.linkOrganizationRor.mutationOptions({
      meta: { errorToast: false },
      onSuccess: (profile) => storeRorWrite(queryClient, userId, profile),
      onError: (error) => {
        if (isRorRecordChanged(error)) return;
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
