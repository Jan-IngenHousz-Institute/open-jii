import { queryOptions } from "@tanstack/react-query";
import { getSyncRuns, getUnregistered } from "./telemetry.functions";
export const unregisteredQuery = queryOptions({
	queryKey: ["unregistered"],
	queryFn: () => getUnregistered(),
});
export const syncRunsQuery = queryOptions({
	queryKey: ["sync-runs"],
	queryFn: () => getSyncRuns(),
	refetchInterval: 15000,
});
