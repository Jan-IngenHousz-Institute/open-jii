import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import {
  zFirmwareAssetPathParam,
  zFirmwareFamilyPathParam,
  zFirmwareReleaseList,
} from "./iot-firmware.schema.ts";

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
  // GitHub serves release assets without CORS headers, so a page cannot fetch them itself.
  downloadIotFirmwareAsset: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/iot/firmware/{family}/releases/{version}/assets/{asset}",
        successStatus: 200,
      }),
    )
    .input(zFirmwareAssetPathParam)
    .output(z.file()),
};
