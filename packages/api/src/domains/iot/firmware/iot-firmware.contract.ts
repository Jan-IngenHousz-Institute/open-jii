import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { zFirmwareFamilyPathParam, zFirmwareReleaseList } from "./iot-firmware.schema.ts";

export const iotFirmwareContract = {
  listIotFirmwareReleases: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/iot/firmware/{family}/releases",
        successStatus: 200,
      }),
    )
    .input(zFirmwareFamilyPathParam)
    .output(zFirmwareReleaseList),
};
