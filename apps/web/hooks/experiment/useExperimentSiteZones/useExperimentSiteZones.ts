import { orpc } from "@/lib/orpc";
import { skipToken, useQuery } from "@tanstack/react-query";

import type { ExperimentLocation } from "@repo/api/domains/experiment/locations/experiment-locations.schema";

/** One of an experiment's sites, with the IANA time zone its coordinates are in. */
export interface SiteZone {
  id: string;
  name: string;
  timezone: string;
}

export type ExperimentSiteZones =
  | { kind: "noExperiment" }
  | { kind: "reading" }
  | { kind: "unread" }
  | { kind: "read"; sites: SiteZone[] };

// The zone map is a large module and only an experiment with a site needs it.
async function zonesOf(locations: ExperimentLocation[]): Promise<SiteZone[]> {
  const { default: tzLookup } = await import("@photostructure/tz-lookup");

  return locations.map(({ id, name, latitude, longitude }) => ({
    id,
    name,
    timezone: tzLookup(latitude, longitude),
  }));
}

/**
 * The time zones of an experiment's sites, worked out from their coordinates in the browser.
 * @param experimentId The experiment, or an empty string while none is picked
 */
export function useExperimentSiteZones(experimentId: string): ExperimentSiteZones {
  const hasExperiment = experimentId !== "";
  const locations = useQuery(
    orpc.experiments.getExperimentLocations.queryOptions({
      input: { id: experimentId },
      enabled: hasExperiment,
    }),
  );

  const located = locations.data;
  const hasSites = located !== undefined && located.length > 0;
  const zones = useQuery({
    queryKey: ["experiment-site-zones", located],
    queryFn: hasSites ? () => zonesOf(located) : skipToken,
    networkMode: "always",
    staleTime: Infinity,
  });

  if (!hasExperiment) {
    return { kind: "noExperiment" };
  }
  if (located !== undefined && !hasSites) {
    return { kind: "read", sites: [] };
  }
  if (zones.data !== undefined) {
    return { kind: "read", sites: zones.data };
  }

  const isUnread = (locations.isError && !hasSites) || zones.isError;
  return isUnread ? { kind: "unread" } : { kind: "reading" };
}
