"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { storeRorWrite } from "@/hooks/organization/organization-ror-cache";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** Removes an organization's ROR link and leaves its fields. Owns its toasts. */
export function useUnlinkOrganizationRor() {
  const queryClient = useQueryClient();
  const { userId } = usePrincipal();
  const { t } = useTranslation();

  return useMutation(
    orpc.organizations.unlinkOrganizationRor.mutationOptions({
      meta: { errorToast: false },
      onSuccess: async (profile) => {
        await storeRorWrite(queryClient, userId, profile);
        toast({ description: t("organizations.ror.unlinked") });
      },
      onError: () => {
        toast({ description: t("organizations.ror.unlinkFailed"), variant: "destructive" });
      },
    }),
  );
}
