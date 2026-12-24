import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useOutboxSnapshot } from "~/features/recent-measurements/hooks/use-outbox-state";
import { queryKeys } from "~/features/recent-measurements/services/measurement-list-cache";

// Longer than the bridge holds back settles, so its last patch lands first.
const SETTLE_DELAY_MS = 2500;

/**
 * Re-reads the lists once when the upload queue runs empty. While it drains,
 * the cache is patched per settle, and a row that failed before it was loaded
 * is missing from the group above. Renders nothing, so the queue's progress
 * does not re-render the list.
 */
export function RefreshWhenDrained() {
  const queryClient = useQueryClient();
  const { isUploading } = useOutboxSnapshot();
  const wasUploading = useRef(isUploading);

  useEffect(() => {
    const drained = wasUploading.current && !isUploading;
    wasUploading.current = isUploading;
    if (!drained) return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.root });
    }, SETTLE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isUploading, queryClient]);

  return null;
}
