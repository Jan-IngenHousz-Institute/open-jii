import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { firstPartyOnly } from "../../../shared/disclosure.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../../visibility/visibility.schema.ts";
import { zIotDevicePathParam } from "../iot.schema.ts";
import {
  zBenchInstrumentDeclaration,
  zBenchInstrumentDeclarationDetail,
  zBenchInstrumentDeclarationList,
  zBenchInstrumentDeclarationPathParam,
  zBenchInstrumentDeclarationRevision,
  zBenchInstrumentDeclarationRevisionPathParam,
  zCalibrationRigDeclaration,
  zCalibrationRigDeclarationPathParam,
  zCreateBenchInstrumentDeclarationBody,
  zListBenchInstrumentDeclarationsQuery,
  zUpdateBenchInstrumentDeclarationInput,
} from "./iot-bench-instrument-declaration.schema.ts";
import {
  zCalibrationDefinition,
  zCalibrationDefinitionDetail,
  zCalibrationDefinitionList,
  zCalibrationDefinitionPathParam,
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
  // may share one. Versioning is not designed yet, so `version` stays at 1.
  listCalibrationDefinitions: basicRead(
    "Browse calibration definitions and versions available to you. Filter by device family when needed.",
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
  // Only the revision a role names, and nothing else of the declaring organization's instruments.
  getCalibrationRigDeclaration: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/rig-declarations/{declarationId}/revisions/{revision}",
        successStatus: 200,
      }),
    )
    .input(zCalibrationRigDeclarationPathParam)
    .output(zCalibrationRigDeclaration),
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

  // Private to the owning organization. An update stores the next revision; revisions never change.
  listBenchInstrumentDeclarations: oc
    .meta(
      openapi({ method: "GET", path: "/api/v1/bench-instrument-declarations", successStatus: 200 }),
    )
    .input(zListBenchInstrumentDeclarationsQuery)
    .output(zBenchInstrumentDeclarationList),
  // Every organization the caller belongs to, in one read: a bench resolves a role from all of them.
  listMyBenchInstrumentDeclarations: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/users/me/bench-instrument-declarations",
        successStatus: 200,
      }),
    )
    .output(zBenchInstrumentDeclarationList),
  getBenchInstrumentDeclaration: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/bench-instrument-declarations/{declarationId}",
        successStatus: 200,
      }),
    )
    .input(zBenchInstrumentDeclarationPathParam)
    .output(zBenchInstrumentDeclarationDetail),
  getBenchInstrumentDeclarationRevision: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/bench-instrument-declarations/{declarationId}/revisions/{revision}",
        successStatus: 200,
      }),
    )
    .input(zBenchInstrumentDeclarationRevisionPathParam)
    .output(zBenchInstrumentDeclarationRevision),
  createBenchInstrumentDeclaration: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/bench-instrument-declarations",
        successStatus: 201,
      }),
    )
    .input(zCreateBenchInstrumentDeclarationBody)
    .output(zBenchInstrumentDeclaration),
  updateBenchInstrumentDeclaration: oc
    .meta(
      openapi({
        method: "PUT",
        path: "/api/v1/bench-instrument-declarations/{declarationId}",
        successStatus: 200,
      }),
    )
    .input(zUpdateBenchInstrumentDeclarationInput)
    .output(zBenchInstrumentDeclaration),
};
