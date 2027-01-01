import { useQuery } from "@tanstack/react-query";
import { getReadingPreview } from "~/shared/db/reading-previews";

export const readingPreviewKey = (id: string) => ["reading-preview", id] as const;

/**
 * The small curve or number of one stored reading. Undefined for readings
 * without a result and for those saved before previews existed.
 */
export function useReadingPreview(id: string) {
  const { data } = useQuery({
    queryKey: readingPreviewKey(id),
    queryFn: () => getReadingPreview(id),
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 5 * 60 * 1000,
  });
  return data ?? undefined;
}
