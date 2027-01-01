import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { queryKeys } from "~/features/recent-measurements/services/measurement-list-cache";
import { readState } from "~/features/recent-measurements/utils/read-state";
import { getMeasurementsOfDay } from "~/shared/db/measurements-storage";

/** From midnight to midnight where the phone is now. */
function localDay(now: Date) {
  const [year, month, date] = [now.getFullYear(), now.getMonth(), now.getDate()];
  return { from: new Date(year, month, date), to: new Date(year, month, date + 1) };
}

/**
 * Every reading of the local day, oldest first, with its upload state. Takes
 * the time from its caller, so a clock beside it is never on another day.
 */
export function useReadingsToday(now: Date) {
  const queryClient = useQueryClient();
  const day = localDay(now);
  const query = useQuery({
    queryKey: queryKeys.day(day.from.toISOString(), day.to.toISOString()),
    queryFn: async () => {
      const rows = await getMeasurementsOfDay(day);
      return rows.map((r) => ({ ...r, key: r.id }));
    },
    networkMode: "always",
    refetchOnMount: true,
  });
  /** Reads everything about the readings again, the counts included. */
  const retry = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.root });
  }, [queryClient]);
  return {
    readings: query.data ?? [],
    ...readState(query),
    retry,
  };
}
