import { listQueries, pageInput } from "@/hooks/resource-list-queries";
import { useResourceList } from "@/hooks/useResourceList";
import { orpc } from "@/lib/orpc";

import {
  zBenchReferenceMark,
  zIotDevicePaginatedList,
  zIotDeviceRung,
  zIotDeviceSort,
} from "@repo/api/domains/iot/iot.schema";
import { zSensorFamily } from "@repo/api/domains/protocol/protocol.schema";

const DEVICE_LIST_FILTERS = {
  status: zIotDeviceRung,
  family: zSensorFamily,
  benchReference: zBenchReferenceMark,
};

export function useIotDeviceList() {
  const list = useResourceList({
    searchKey: "q",
    filters: DEVICE_LIST_FILTERS,
    sort: zIotDeviceSort,
    query: (view) => listQueries(orpc).iot.listIotDevices.queryOptions({ input: pageInput(view) }),
  });
  const statusCounts = zIotDevicePaginatedList.shape.statusCounts.safeParse(
    list.data && "statusCounts" in list.data ? list.data.statusCounts : undefined,
  ).data;

  return { ...list, statusCounts };
}
