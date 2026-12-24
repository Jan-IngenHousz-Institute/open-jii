import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../shared/basic-read.ts";
import { excludedFromBasicReads, nonDelegable } from "../../shared/disclosure.ts";
import {
  zDeviceExperimentList,
  zDeviceFirmwareHistory,
  zDeviceMonitoring,
  zDeviceOnboardingConfig,
  zIotCredentials,
  zIotDevice,
  zIotDeviceActivity,
  zIotDeviceDetail,
  zMonitoringRangeQuery,
  zIotDeviceFilterQuery,
  zIotDeviceListResponse,
  zIotDevicePathParam,
  zIotFleetMonitoring,
  zIotFleetMonitoringQuery,
  zDeviceObservedExperiments,
  zObservedExperimentsQuery,
  zIotUploadUrl,
  zEnsureMobileDeviceBody,
  zIotUploadUrlRequest,
  zIssueIotCredentialsResponse,
  zIssueIotSettingsImageBody,
  zIotSettingsImage,
  zLookupIotDeviceQuery,
  zLookupIotDeviceResponse,
  zOnboardDeviceBody,
  zBulkRegisterIotDevicesBody,
  zBulkRegisterIotDevicesResult,
  zRegisterIotDeviceBody,
  zRegisterIotDeviceResponse,
  zUpdateIotDeviceBody,
} from "./iot.schema.ts";

export const iotContract = {
  getCredentials: nonDelegable
    .meta(openapi({ method: "GET", path: "/api/v1/iot/credentials", successStatus: 200 }))
    .output(zIotCredentials),
  getUploadUrl: nonDelegable
    .meta(openapi({ method: "POST", path: "/api/v1/iot/upload-url", successStatus: 200 }))
    .input(zIotUploadUrlRequest)
    .output(zIotUploadUrl),

  // IotDevice registry (owner-scoped)
  // Idempotent per-phone self-registration; 200 whether the row was created
  // or already existed. The path is static, so it cannot collide with the
  // {deviceId} param routes.
  ensureMobileDevice: oc
    .meta(openapi({ method: "POST", path: "/api/v1/devices/mobile", successStatus: 200 }))
    .input(zEnsureMobileDeviceBody)
    .output(zIotDevice),
  listIotDevices: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=device with the same filters. Send search text as query and read the list from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zIotDeviceFilterQuery)
    .output(zIotDeviceListResponse),
  // Fleet-scoped warehouse facts for the devices overview. The static path
  // segment must be registered before GET /devices/{deviceId} so it can never
  // be read as a device id.
  getIotFleetMonitoring: excludedFromBasicReads("device-state")
    .meta(openapi({ method: "GET", path: "/api/v1/devices/monitoring", successStatus: 200 }))
    .input(zIotFleetMonitoringQuery)
    .output(zIotFleetMonitoring),
  // A unit by the family and serial it reports. Registered before GET /devices/{deviceId}
  // for the same reason as monitoring.
  lookupIotDevice: oc
    .meta(openapi({ method: "GET", path: "/api/v1/devices/lookup", successStatus: 200 }))
    .input(zLookupIotDeviceQuery)
    .output(zLookupIotDeviceResponse),
  registerIotDevice: oc
    .meta(openapi({ method: "POST", path: "/api/v1/devices", successStatus: 201 }))
    .input(zRegisterIotDeviceBody)
    .output(zRegisterIotDeviceResponse),
  bulkRegisterIotDevices: oc
    .meta(openapi({ method: "POST", path: "/api/v1/devices/bulk", successStatus: 200 }))
    .input(zBulkRegisterIotDevicesBody)
    .output(zBulkRegisterIotDevicesResult),
  getIotDevice: oc
    .meta(openapi({ method: "GET", path: "/api/v1/devices/{deviceId}", successStatus: 200 }))
    .input(zIotDevicePathParam)
    .output(zIotDeviceDetail),
  // Pipeline-computed last data arrival; served apart from the device detail so
  // list/detail never wait on the SQL warehouse.
  getIotDeviceActivity: excludedFromBasicReads("device-state")
    .meta(
      openapi({ method: "GET", path: "/api/v1/devices/{deviceId}/activity", successStatus: 200 }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDeviceActivity),
  // One warehouse scan for the reported version, split out of the monitoring
  // fan-out so a caller that only needs firmware does not pay for sessions,
  // throughput, battery and measurements too.
  getDeviceFirmwareHistory: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/firmware-history",
        successStatus: 200,
      }),
    )
    .input(zMonitoringRangeQuery)
    .output(zDeviceFirmwareHistory),
  // Monitoring dashboard data (warehouse-backed, range-scoped): one call per
  // range change. Unlike the tile endpoints this fails loudly; the dashboard
  // owns the error state.
  getDeviceMonitoring: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/monitoring",
        successStatus: 200,
      }),
    )
    .input(zMonitoringRangeQuery)
    .output(zDeviceMonitoring),
  updateIotDevice: oc
    .meta(openapi({ method: "PATCH", path: "/api/v1/devices/{deviceId}", successStatus: 200 }))
    .input(zIotDevicePathParam.merge(zUpdateIotDeviceBody))
    .output(zIotDevice),
  deleteIotDevice: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/devices/{deviceId}", successStatus: 204 }))
    .input(zIotDevicePathParam)
    .output(z.void()),
  issueIotCredentials: nonDelegable
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/credentials",
        successStatus: 201,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zIssueIotCredentialsResponse),
  rotateIotCredentials: nonDelegable
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/credentials/rotate",
        successStatus: 201,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zIssueIotCredentialsResponse),
  revokeIotCredentials: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/devices/{deviceId}/credentials",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDevice),

  // Retiring keeps the record and its history but takes the device out of
  // service: its broker access is cut and it leaves every attention list and
  // picker. Reinstating returns an instrument as registered, since its
  // certificate is gone, and a phone straight to active.
  retireIotDevice: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/devices/{deviceId}/retire", successStatus: 200 }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDevice),
  reinstateIotDevice: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/devices/{deviceId}/reinstate", successStatus: 200 }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDevice),
  markIotDeviceBenchReference: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/bench-reference",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDevice),
  unmarkIotDeviceBenchReference: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/devices/{deviceId}/bench-reference",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zIotDevice),

  // Onboarding: bind the device to experiments and return the config to hand
  // to the hardware. An empty body re-issues the config without new bindings.
  onboardDevice: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/devices/{deviceId}/onboard", successStatus: 200 }),
    )
    .input(zIotDevicePathParam.merge(zOnboardDeviceBody))
    .output(zDeviceOnboardingConfig),
  // An Ambyte's bench flash: issues the device's credentials, or rotates them when it holds a
  // certificate, onboards it to one experiment and answers with the settings image to write.
  // The image holds the private key and the Wi-Fi passwords, so it exists only in this answer.
  issueIotSettingsImage: nonDelegable
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/devices/{deviceId}/settings-image",
        successStatus: 201,
      }),
    )
    .input(zIotDevicePathParam.merge(zIssueIotSettingsImageBody))
    .output(zIotSettingsImage),
  listDeviceExperiments: basicRead(
    "Find experiments linked to a device by deviceId, with their status and when each link was added.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/experiments",
        successStatus: 200,
      }),
    )
    .input(zIotDevicePathParam)
    .output(zDeviceExperimentList),
  // The same resource through the warehouse's eyes: what the device's stored
  // rows claim it fed, windowed. Separate from the binding list above so a
  // cheap relationship read never waits on a warehouse scan.
  listDeviceObservedExperiments: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/devices/{deviceId}/experiments/observed",
        successStatus: 200,
      }),
    )
    .input(zObservedExperimentsQuery)
    .output(zDeviceObservedExperiments),
};
