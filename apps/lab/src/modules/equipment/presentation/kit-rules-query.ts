import { queryOptions } from "@tanstack/react-query";
import {
	getKitAdministration,
	getKitMappingNotices,
} from "./kit-rules.functions.ts";

export const kitMappingNoticesQuery = queryOptions({
	queryKey: ["kit-mapping-notices"],
	queryFn: () => getKitMappingNotices(),
});

export const kitAdministrationQuery = queryOptions({
	queryKey: ["kit-administration"],
	queryFn: () => getKitAdministration(),
});
export type KitAdministration = Awaited<
	ReturnType<typeof getKitAdministration>
>;
