import { useEffect } from "react";
import { useSession } from "~/features/auth/hooks/use-session";
import { useSensorChoiceStore } from "~/features/connection/stores/use-sensor-choice-store";

/**
 * Drops what the app holds in memory for one person once they are no longer the one signed in,
 * whether they signed out or a refused session signed them out.
 */
export function SessionCleanup(): null {
  const { user } = useSession();
  const clearChoices = useSensorChoiceStore((s) => s.clear);

  useEffect(() => clearChoices, [clearChoices, user?.id]);

  return null;
}
