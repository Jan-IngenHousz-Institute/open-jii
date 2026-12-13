import { queryOptions } from "@tanstack/react-query";
import { getAdministration } from "./auth.functions";

export const administrationQuery = (userId: string) =>
	queryOptions({
		queryKey: ["administration", userId],
		queryFn: () => getAdministration(),
		staleTime: 60 * 1000,
	});
