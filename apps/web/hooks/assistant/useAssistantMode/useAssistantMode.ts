import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { shouldRetryQuery } from "@/util/query-retry";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AssistantPreferences } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** Whether changes run without a yes, as the server holds it for every tab. */
export function useAssistantMode(userId: string) {
  const { t } = useTranslation("assistant");
  const queryClient = useQueryClient();
  const queryKey = withPrincipal(orpc.assistant.getPreferences.queryKey({ input: {} }), userId);

  const { data, isError, errorUpdateCount, refetch } = useQuery(
    orpc.assistant.getPreferences.queryOptions({
      input: {},
      queryKey,
      // Another tab can change it.
      staleTime: 0,
      retry: shouldRetryQuery,
    }),
  );
  const save = useMutation(
    orpc.assistant.updatePreferences.mutationOptions({
      // Offline, the default would change the mode at some later moment.
      networkMode: "always",
      // One after the other, so the last choice is the one that stays.
      scope: { id: "assistant-mode" },
      meta: { errorToast: false },
      onSuccess: (saved) => queryClient.setQueryData<AssistantPreferences>(queryKey, saved),
      onError: () => toast({ title: t("mode.notSaved"), variant: "destructive" }),
      // Takes the place of a read that began earlier, and finds what another tab saved since.
      onSettled: () => void queryClient.invalidateQueries({ queryKey }),
    }),
  );
  const mutationKey = orpc.assistant.updatePreferences.mutationKey();
  return {
    allowChanges: data?.allowChanges,
    /**
     * Whether the last read failed, also with an older mode at hand, since another tab can have
     * changed it. Stays true while it is read again, where a first read no longer counts as an error.
     */
    hasFailed: isError || (!data && errorUpdateCount > 0),
    refetch,
    isSaving: useIsMutating({ mutationKey }) > 0,
    setAllowChanges: (allowChanges: boolean) => save.mutate({ allowChanges }),
  };
}
