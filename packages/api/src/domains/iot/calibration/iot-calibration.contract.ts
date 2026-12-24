import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { excludedFromBasicReads } from "../../../shared/disclosure.ts";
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
  zCalibrationDefinitionRunChart,
  zCalibrationDefinitionRunPage,
  zCalibrationDefinitionRunsQuery,
  zCalibrationDefinitionVersion,
  zCalibrationDefinitionVersionList,
  zCalibrationDefinitionVersionPathParam,
  zCalibrationVersionForFirmwareQuery,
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
  zListCalibrationDefinitionRunsQuery,
  zListCalibrationDefinitionsQuery,
  zReportDeviceCalibrationWriteBody,
} from "./iot-calibration.schema.ts";

export const iotCalibrationContract = {
  // A name is a label, as it is for a protocol or a workbook, not a key: two definitions
  // may share one.
  listCalibrationDefinitions: basicRead(
    "Browse calibration definitions and versions available to you. Filter by device family, or by whether a definition is released, when needed. Given a unit's firmware, each definition says which version runs on it and which instruments that needs, or why none does.",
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
  // New version: the next number opens as a draft from the latest release. A calibration has at
  // most one draft, so on a draft this changes nothing and answers with it.
  createCalibrationDraft: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/calibration-definitions/{definitionId}/draft",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionPathParam)
    .output(zCalibrationDefinition),
  listCalibrationDefinitionVersions: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/versions",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionPathParam)
    .output(zCalibrationDefinitionVersionList),
  getCalibrationDefinitionVersion: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/versions/{version}",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionVersionPathParam)
    .output(zCalibrationDefinitionVersion),
  // The latest released version, by number, whose firmware range holds what the unit reported.
  getCalibrationVersionForFirmware: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/version",
        successStatus: 200,
      }),
    )
    .input(zCalibrationVersionForFirmwareQuery)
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
  listDeviceCalibrationRuns: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/calibration-runs",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zCalibrationRunList),
  // A calibration's runs on the devices the caller's Devices page lists, newest first; a device
  // readable only through an experiment it is bound to is not one of them.
  listCalibrationDefinitionRuns: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/runs",
        successStatus: 200,
      }),
    )
    .input(zListCalibrationDefinitionRunsQuery)
    .output(zCalibrationDefinitionRunPage),
  // The same runs as the chart draws them, the newest of them at most.
  getCalibrationDefinitionRunChart: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-definitions/{definitionId}/runs/chart",
        successStatus: 200,
      }),
    )
    .input(zCalibrationDefinitionRunsQuery)
    .output(zCalibrationDefinitionRunChart),
  getCalibrationRun: excludedFromBasicReads("device-state")
    .meta(openapi({ method: "GET", path: "/api/v1/calibration-runs/{runId}", successStatus: 200 }))
    .input(zCalibrationRunPathParam)
    .output(zCalibrationRunDetail),
  // What approving the run applied to its device, with every write and what the unit answered.
  getRunDeviceCalibration: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/calibration-runs/{runId}/calibration",
        successStatus: 200,
        description:
          "Answers with the calibration a run's approval applied, including every write to the unit and its replies, or null while the run has not been approved.",
      }),
    )
    .input(zCalibrationRunPathParam)
    .output(zDeviceCalibration.nullable()),

  // Approval supersedes the blocks it holds; rejection is terminal and keeps the diagnostics.
  approveCalibrationRun: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/calibration-runs/{runId}/approve",
        successStatus: 201,
        description:
          "Applies a computed run's coefficients to its device. Each block replaces the one in force under the same name, and blocks this run did not compute stay in force. Approving a run you already approved answers with the calibration that approval applied, even if a later one superseded it since. A run somebody else reviewed, or one that was rejected, is refused.",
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
        description:
          "Closes a computed or failed run with nothing applied. Rejecting a run you already rejected answers with that run. A run somebody else reviewed, or one that was approved, is refused.",
      }),
    )
    .input(zCalibrationRunPathParam)
    .output(zCalibrationRun),

  getActiveDeviceCalibration: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/calibration",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zActiveDeviceCalibration.nullable()),
  listDeviceCalibrations: excludedFromBasicReads("device-state")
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
        description:
          "Records one write of a calibration to its unit. The calibration counts as written once every block of it that is still in force has verified. A block a later approval replaced is logged and changes nothing else, and a calibration with no block left in force is refused.",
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
