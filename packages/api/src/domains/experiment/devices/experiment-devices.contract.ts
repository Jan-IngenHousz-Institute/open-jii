import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { firstPartyOnly } from "../../../shared/disclosure.ts";
import {
  zExperimentDevicePathParam,
  zExperimentDeviceSeries,
  zExperimentDeviceSeriesQuery,
  zExperimentDevicesOverview,
  zExperimentDevicesQuery,
} from "./experiment-devices.schema.ts";

export const experimentDevicesContract = {
  listExperimentDevices: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/devices", successStatus: 200 }))
    .input(zExperimentDevicesQuery)
    .output(zExperimentDevicesOverview),
  getExperimentDeviceSeries: firstPartyOnly("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/device-series",
        successStatus: 200,
      }),
    )
    .input(zExperimentDeviceSeriesQuery)
    .output(zExperimentDeviceSeries),
  removeExperimentDevice: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/devices/{deviceId}",
        successStatus: 204,
      }),
    )
    .input(zExperimentDevicePathParam)
    .output(z.void()),
};
