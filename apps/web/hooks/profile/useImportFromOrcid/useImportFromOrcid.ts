import {
  isOrcidRecordChanged,
  isOrcidUnavailable,
  isProfileListChanged,
} from "@/hooks/profile/orcid-import-error";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/**
 * Imports the ticked fields from the person's ORCID record. Owns its failure toast, except for
 * a changed record, which the dialog shows in place.
 */
export function useImportFromOrcid() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("account");

  return useMutation(
    orpc.users.importFromOrcid.mutationOptions({
      meta: { errorToast: false },
      onError: (error) => {
        if (isOrcidRecordChanged(error)) return;
        toast({
          description: isOrcidUnavailable(error)
            ? t("settings.OrcidImport.importUnreachable")
            : isProfileListChanged(error)
              ? t("settings.saveConflict")
              : t("settings.OrcidImport.importFailed"),
          variant: "destructive",
        });
      },
      // Not awaited, so the dialog is not held until the profile has answered again. The
      // caller's profile name is searchable inside organizations they belong to.
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: orpc.users.getUserProfile.key() });
        void queryClient.invalidateQueries({ queryKey: orpc.search.globalSearch.key() });
      },
    }),
  );
}
