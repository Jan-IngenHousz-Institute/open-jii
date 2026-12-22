import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { queryKeys } from "~/features/recent-measurements/services/measurement-list-cache";
import { computeDayKey, getMeasurementsOfDay } from "~/shared/db/measurements-storage";

const MINUTE = 60_000;

function today(): string {
  return computeDayKey(new Date().toISOString());
}

/** The local day, moving on at midnight while the app stays open. */
function useToday(): string {
  const [dayKey, setDayKey] = useState(today);
  useEffect(() => {
    const id = setInterval(() => setDayKey(today()), MINUTE);
    return () => clearInterval(id);
  }, []);
  return dayKey;
}

/** Every reading of the local day, oldest first, with its upload state. */
export function useReadingsToday() {
  const dayKey = useToday();
  const query = useQuery({
    queryKey: queryKeys.day(dayKey),
    queryFn: async () => {
      const rows = await getMeasurementsOfDay(dayKey);
      return rows.map((r) => ({ ...r, key: r.id }));
    },
    networkMode: "always",
    refetchOnMount: true,
  });
  return { readings: query.data ?? [], isLoading: query.isLoading };
}
