import {
  isAffiliationChanged,
  isRorRecordChanged,
  isRorRecordNotActive,
  isRorUnavailable,
} from "@/hooks/organization/ror-error";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** Sets the person's affiliation from a ROR record. Owns its toasts. */
export function useSetAffiliationFromRor() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("account");

  return useMutation(
    orpc.users.setAffiliationFromRor.mutationOptions({
      meta: { errorToast: false },
      onSuccess: () => {
        toast({ description: t("settings.saved") });
      },
      onError: (error) => {
        const changed = isRorRecordChanged(error);
        // The list showed a name ROR no longer holds, or a record it no longer lists, so it is
        // asked again.
        if (changed || isRorRecordNotActive(error)) {
          void queryClient.invalidateQueries({
            queryKey: orpc.organizations.searchRorOrganizations.key(),
          });
        }
        toast({
          description: isRorUnavailable(error)
            ? t("settings.ProfileInformationCard.affiliationPickUnreachable")
            : changed
              ? t("settings.ProfileInformationCard.affiliationPickChanged")
              : isAffiliationChanged(error)
                ? t("settings.saveConflict")
                : t("settings.ProfileInformationCard.affiliationPickFailed"),
          variant: "destructive",
        });
      },
      // Returned, so the pick settles only once the profile shows what it saved.
      onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.users.getUserProfile.key() }),
    }),
  );
}
