import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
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

/**
 * The device list. Without calibration, a stray `benchReference` param is neither applied nor
 * counted as an active filter.
 */
export function useIotDeviceList() {
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const list = useResourceList({
    searchKey: "q",
    filters: DEVICE_LIST_FILTERS,
    sort: zIotDeviceSort,
    query: (view) =>
      listQueries(orpc).iot.listIotDevices.queryOptions({
        input: pageInput(
          isCalibrationEnabled
            ? view
            : { ...view, filters: { ...view.filters, benchReference: [] } },
        ),
      }),
  });
  const statusCounts = zIotDevicePaginatedList.shape.statusCounts.safeParse(
    list.data && "statusCounts" in list.data ? list.data.statusCounts : undefined,
  ).data;

  if (isCalibrationEnabled) return { ...list, statusCounts };
  return {
    ...list,
    statusCounts,
    filters: { ...list.filters, benchReference: [] },
    hasActiveFilters: list.filters.status.length > 0 || list.filters.family.length > 0,
  };
}
