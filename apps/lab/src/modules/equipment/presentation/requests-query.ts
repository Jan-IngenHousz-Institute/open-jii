import { queryOptions } from "@tanstack/react-query";

import { getRequestBoard } from "./requests.functions.ts";
export const requestsQuery = queryOptions({
  queryKey: ["requests"],
  queryFn: () => getRequestBoard(),
});
