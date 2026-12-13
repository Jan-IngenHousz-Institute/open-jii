import { queryOptions } from "@tanstack/react-query";
import { getRequestBoard } from "./requests.functions";
export const requestsQuery = queryOptions({
	queryKey: ["requests"],
	queryFn: () => getRequestBoard(),
});
