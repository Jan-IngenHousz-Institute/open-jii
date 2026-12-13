import { queryOptions } from "@tanstack/react-query";
import { notFound, redirect } from "@tanstack/react-router";

import type { SeedQueryScope } from "./seeds-query.ts";
import {
  getSeedLotTrials,
  getSeedSowingPackets,
  getSeedTrial,
  getSeedTrials,
} from "./seeds-trials.functions.ts";
export type SeedTrialQueryScope = SeedQueryScope;
const freshness = { staleTime: 0, gcTime: 0, retry: false } as const;
async function readTrialPage<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && error.message === "Seed record was not found")
      throw notFound({ routeId: "/_protected/seeds" });
    if (error instanceof Error && error.message === "Unauthorized")
      throw redirect({
        to: "/login",
        search: { redirect: "/seeds", error: "" },
      });
    throw error;
  }
}
export const seedTrialsQuery = (scope: SeedTrialQueryScope) =>
  queryOptions({
    queryKey: [...scope, "trials"],
    queryFn: () => readTrialPage(() => getSeedTrials()),
    ...freshness,
  });
export const seedTrialQuery = (scope: SeedTrialQueryScope, trialId: string) =>
  queryOptions({
    queryKey: [...scope, "trials", trialId],
    queryFn: () => readTrialPage(() => getSeedTrial({ data: { trialId } })),
    ...freshness,
  });
export const seedSowingPacketsQuery = (scope: SeedTrialQueryScope) =>
  queryOptions({
    queryKey: [...scope, "sowing-packets"],
    queryFn: () => readTrialPage(() => getSeedSowingPackets()),
    ...freshness,
  });
export const seedLotTrialsQuery = (scope: SeedTrialQueryScope, lotId: string) =>
  queryOptions({
    queryKey: [...scope, "lot-trials", lotId],
    queryFn: () => readTrialPage(() => getSeedLotTrials({ data: { lotId } })),
    ...freshness,
  });
export type SeedTrialDetail = Awaited<ReturnType<typeof getSeedTrial>>;
export type SeedSowingPacket = Awaited<ReturnType<typeof getSeedSowingPackets>>[number];
