"use client";

import { invalidateFamilies } from "@/hooks/organization/organization-cache";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { OrganizationProfileDisplay } from "@repo/api/domains/organization/organization.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

export interface UseSetOrganizationProfileDisplayOptions {
  onSuccess?: (display: OrganizationProfileDisplay) => void;
  onError?: (error: Error) => void;
}

/** Whether the caller's profile lists one of their organizations. Owns its failure toast. */
export function useSetOrganizationProfileDisplay(
  options: UseSetOrganizationProfileDisplayOptions = {},
) {
  const queryClient = useQueryClient();
  const { t } = useTranslation("account");

  return useMutation(
    orpc.organizations.setOrganizationProfileDisplay.mutationOptions({
      onSuccess: (display) => {
        options.onSuccess?.(display);
      },
      onError: (error) => {
        toast({ description: t("settings.MemberOfCard.saveFailed"), variant: "destructive" });
        options.onError?.(error);
      },
      onSettled: async () => {
        await invalidateFamilies(queryClient, [orpc.organizations.listMyOrganizations.key()]);
      },
    }),
  );
}
