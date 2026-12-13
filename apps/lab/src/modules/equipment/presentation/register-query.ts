import { queryOptions } from "@tanstack/react-query";

import { getRegister, getTimeline } from "./register.functions.ts";
export const registerQuery = queryOptions({
  queryKey: ["register"],
  queryFn: () => getRegister(),
});
export const timelineQuery = (tag: string) =>
  queryOptions({
    queryKey: ["timeline", tag],
    queryFn: () => getTimeline({ data: { tag } }),
  });
export type Register = Awaited<ReturnType<typeof getRegister>>;
export type Unit = Register["assets"][number];
