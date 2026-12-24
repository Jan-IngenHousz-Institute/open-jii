import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** The latest action of each of the group's devices this person may open, in one read. */
export const useIotDeviceGroupLatestActions = (groupId: string) => {
  return useQuery(orpc.iot.listIotDeviceGroupLatestActions.queryOptions({ input: { groupId } }));
};
