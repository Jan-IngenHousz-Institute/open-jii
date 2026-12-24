import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { excludedFromBasicReads } from "../../../shared/disclosure.ts";
import {
  zCredentialsAction,
  zDeviceActionList,
  zDeviceActionListQuery,
  zFinishDeviceCredentialsWriteBody,
  zFinishDeviceFlashBody,
  zFlashAction,
  zStartDeviceCredentialsWriteBody,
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
  // The settings image route starts the first write's row; a retry of the bytes the page holds
  // starts its own here.
  startDeviceCredentialsWrite: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/credential-writes",
        successStatus: 201,
      }),
    )
    .input(zStartDeviceCredentialsWriteBody)
    .output(zCredentialsAction),
  finishDeviceCredentialsWrite: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/devices/{deviceId}/credential-writes/{writeId}",
        successStatus: 200,
      }),
    )
    .input(zFinishDeviceCredentialsWriteBody)
    .output(zCredentialsAction),
  listDeviceActions: excludedFromBasicReads("device-state")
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
