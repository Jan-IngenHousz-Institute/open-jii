import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

export const notificationPreferencesKey = (userId: string | undefined) =>
  withPrincipal(orpc.notifications.getNotificationPreferences.queryKey(), userId);

export const useNotificationPreferences = () => {
  const { userId, isPending: isSessionPending } = usePrincipal();

  return useQuery(
    orpc.notifications.getNotificationPreferences.queryOptions({
      queryKey: notificationPreferencesKey(userId),
      enabled: !isSessionPending && !!userId,
    }),
  );
};
