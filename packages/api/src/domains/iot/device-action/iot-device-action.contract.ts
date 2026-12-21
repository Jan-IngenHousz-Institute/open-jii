import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { firstPartyOnly } from "../../../shared/disclosure.ts";
import {
  zDeviceActionList,
  zDeviceActionListQuery,
  zFinishDeviceFlashBody,
  zFlashAction,
  zStartDeviceFlashBody,
} from "./iot-device-action.schema.ts";

export const iotDeviceActionContract = {
  // A browser can close mid-flash, so the row is written before the unit is touched and
  // finished once the client knows the result.
  startDeviceFlash: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/flashes",
        successStatus: 201,
      }),
    )
    .input(zStartDeviceFlashBody)
    .output(zFlashAction),
  finishDeviceFlash: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/devices/{deviceId}/flashes/{flashId}",
        successStatus: 200,
      }),
    )
    .input(zFinishDeviceFlashBody)
    .output(zFlashAction),
  listDeviceActions: firstPartyOnly("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/actions",
        successStatus: 200,
      }),
    )
    .input(zDeviceActionListQuery)
    .output(zDeviceActionList),
};
