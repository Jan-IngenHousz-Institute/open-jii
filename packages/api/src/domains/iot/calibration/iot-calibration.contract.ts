import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { firstPartyOnly } from "../../../shared/disclosure.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../../visibility/visibility.schema.ts";
import { zIotDevicePathParam } from "../iot.schema.ts";
import {
  zCalibrationDefinition,
  zCalibrationDefinitionDetail,
  zCalibrationDefinitionList,
  zCalibrationDefinitionPathParam,
  zCalibrationDefinitionVersion,
  zCalibrationRun,
  zCalibrationRunDetail,
  zCalibrationRunList,
  zCalibrationRunPathParam,
  zCreateCalibrationDefinitionBody,
  zUpdateCalibrationDefinitionBody,
  zCreateCalibrationRunBody,
  zCreateExternalCalibrationRunBody,
  zActiveDeviceCalibration,
  zDeviceCalibration,
  zDeviceCalibrationList,
  zListCalibrationDefinitionsQuery,
  zReportDeviceCalibrationWriteBody,
} from "./iot-calibration.schema.ts";

export const iotCalibrationContract = {
  // A name is a label, as it is for a protocol or a workbook, not a key: two definitions
  // may share one.
  listCalibrationDefinitions: basicRead(
    "Browse calibration definitions and versions available to you. Filter by device family, or by whether a definition is released, when needed.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/calibration-definitions", successStatus: 200 }))
    .input(zListCalibrationDefinitionsQuery)
    .output(zCalibrationDefinitionList),
  getCalibrationDefinition: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionPathParam)
    .output(zCalibrationDefinitionDetail),
  createCalibrationDefinition: oc
    .meta(openapi({ method: "POST", path: "/api/v1/calibration-definitions", successStatus: 201 }))
    .input(zCreateCalibrationDefinitionBody)
    .output(zCalibrationDefinition),
  updateCalibrationDefinition: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/calibration-definitions/{definitionId}",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionPathParam.merge(zUpdateCalibrationDefinitionBody))
    .output(zCalibrationDefinition),
  deleteCalibrationDefinition: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/calibration-definitions/{definitionId}",
        successStatus: 204,
      }),
    )
    .input(zCalibrationDefinitionPathParam)
    .output(z.void()),
  // Release freezes the draft into a version runs rely on. It is not Publish, which is visibility.
  releaseCalibrationDefinition: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/calibration-definitions/{definitionId}/versions",
        successStatus: 201,
      }),
    )
    .input(zCalibrationDefinitionPathParam)
    .output(zCalibrationDefinitionVersion),
  // Publish (monotonic private→public, gated on `manage`).
  setCalibrationDefinitionVisibility: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/calibration-definitions/{definitionId}/visibility",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),

  createCalibrationRun: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/calibration-runs",
        successStatus: 201,
      }),
    )
    .input(zCreateCalibrationRunBody)
    .output(zCalibrationRun),
  createExternalCalibrationRun: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/calibration-runs/external",
        successStatus: 201,
      }),
    )
    .input(zCreateExternalCalibrationRunBody)
    .output(zCalibrationRun),
  listDeviceCalibrationRuns: firstPartyOnly("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/calibration-runs",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zCalibrationRunList),
  getCalibrationRun: firstPartyOnly("device-state")
    .meta(openapi({ method: "GET", path: "/api/v1/calibration-runs/{runId}", successStatus: 200 }))
    .input(zCalibrationRunPathParam)
    .output(zCalibrationRunDetail),

  // Approval supersedes the active calibration; rejection is terminal and keeps the diagnostics.
  approveCalibrationRun: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/calibration-runs/{runId}/approve",
        successStatus: 201,
      }),
    )
    .input(zCalibrationRunPathParam)
    .output(zDeviceCalibration),
  rejectCalibrationRun: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/calibration-runs/{runId}/reject",
        successStatus: 200,
      }),
    )
    .input(zCalibrationRunPathParam)
    .output(zCalibrationRun),

  getActiveDeviceCalibration: firstPartyOnly("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/calibration",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zActiveDeviceCalibration.nullable()),
  listDeviceCalibrations: firstPartyOnly("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/calibrations",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zDeviceCalibrationList),
  reportDeviceCalibrationWrite: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-calibrations/{calibrationId}/written",
        successStatus: 200,
      }),
    )
    .input(zReportDeviceCalibrationWriteBody)
    .output(zDeviceCalibration),
};
