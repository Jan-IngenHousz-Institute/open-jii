import { oc } from "@orpc/contract";
import { z } from "zod";

import {
  zDeviceExperimentList,
  zDeviceFirmwareHistory,
  zDeviceMonitoring,
  zDeviceOnboardingConfig,
  zDeviceRegistryWebhookPayload,
  zDeviceRegistryWebhookResponse,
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
  zEnsureConnectedDeviceBody,
  zEnsureConnectedDeviceResult,
  zIotUploadUrlRequest,
  zIssueIotCredentialsResponse,
  zOnboardDeviceBody,
  zBulkRegisterIotDevicesBody,
  zBulkRegisterIotDevicesResult,
  zRegisterIotDeviceBody,
  zRegisterIotDeviceResponse,
} from "./iot.schema.ts";

export const iotContract = {
  getCredentials: oc
    .route({ method: "GET", path: "/api/v1/iot/credentials", successStatus: 200 })
    .output(zIotCredentials),
  getUploadUrl: oc
    .route({ method: "POST", path: "/api/v1/iot/upload-url", successStatus: 200 })
    .input(zIotUploadUrlRequest)
    .output(zIotUploadUrl),

  // Device registry webhook (Databricks lineage). Authenticated by HmacGuard.
  getDeviceRegistry: oc
    .route({ method: "POST", path: "/api/v1/iot/devices/registry", successStatus: 200 })
    .input(zDeviceRegistryWebhookPayload)
    .output(zDeviceRegistryWebhookResponse),

  // IotDevice registry (owner-scoped)
  // Idempotent per-phone self-registration; 200 whether the row was created
  // or already existed. The path is static, so it cannot collide with the
  // {deviceId} param routes.
  ensureMobileDevice: oc
    .route({ method: "POST", path: "/api/v1/devices/mobile", successStatus: 200 })
    .input(zEnsureMobileDeviceBody)
    .output(zIotDevice),
  // Idempotent registration of a unit the mobile app connected, by family and serial.
  // Static path, like the phone route above.
  ensureConnectedDevice: oc
    .route({ method: "POST", path: "/api/v1/devices/connected", successStatus: 200 })
    .input(zEnsureConnectedDeviceBody)
    .output(zEnsureConnectedDeviceResult),
  listIotDevices: oc
    .route({ method: "GET", path: "/api/v1/devices", successStatus: 200 })
    .input(zIotDeviceFilterQuery)
    .output(zIotDeviceListResponse),
  // Fleet-scoped warehouse facts for the devices overview. The static path
  // segment must be registered before GET /devices/{deviceId} so it can never
  // be read as a device id.
  getIotFleetMonitoring: oc
    .route({ method: "GET", path: "/api/v1/devices/monitoring", successStatus: 200 })
    .input(zIotFleetMonitoringQuery)
    .output(zIotFleetMonitoring),
  registerIotDevice: oc
    .route({ method: "POST", path: "/api/v1/devices", successStatus: 201 })
    .input(zRegisterIotDeviceBody)
    .output(zRegisterIotDeviceResponse),
  bulkRegisterIotDevices: oc
    .route({ method: "POST", path: "/api/v1/devices/bulk", successStatus: 200 })
    .input(zBulkRegisterIotDevicesBody)
    .output(zBulkRegisterIotDevicesResult),
  getIotDevice: oc
    .route({ method: "GET", path: "/api/v1/devices/{deviceId}", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zIotDeviceDetail),
  // Pipeline-computed last data arrival; served apart from the device detail so
  // list/detail never wait on the SQL warehouse.
  getIotDeviceActivity: oc
    .route({ method: "GET", path: "/api/v1/devices/{deviceId}/activity", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zIotDeviceActivity),
  // One warehouse scan for the reported version, split out of the monitoring
  // fan-out so a caller that only needs firmware does not pay for sessions,
  // throughput, battery and measurements too.
  getDeviceFirmwareHistory: oc
    .route({
      method: "GET",
      path: "/api/v1/devices/{deviceId}/firmware-history",
      successStatus: 200,
    })
    .input(zMonitoringRangeQuery)
    .output(zDeviceFirmwareHistory),
  // Monitoring dashboard data (warehouse-backed, range-scoped): one call per
  // range change. Unlike the tile endpoints this fails loudly; the dashboard
  // owns the error state.
  getDeviceMonitoring: oc
    .route({
      method: "GET",
      path: "/api/v1/devices/{deviceId}/monitoring",
      successStatus: 200,
    })
    .input(zMonitoringRangeQuery)
    .output(zDeviceMonitoring),
  deleteIotDevice: oc
    .route({ method: "DELETE", path: "/api/v1/devices/{deviceId}", successStatus: 204 })
    .input(zIotDevicePathParam)
    .output(z.void()),
  issueIotCredentials: oc
    .route({ method: "POST", path: "/api/v1/devices/{deviceId}/credentials", successStatus: 201 })
    .input(zIotDevicePathParam)
    .output(zIssueIotCredentialsResponse),
  rotateIotCredentials: oc
    .route({
      method: "POST",
      path: "/api/v1/devices/{deviceId}/credentials/rotate",
      successStatus: 201,
    })
    .input(zIotDevicePathParam)
    .output(zIssueIotCredentialsResponse),
  revokeIotCredentials: oc
    .route({ method: "DELETE", path: "/api/v1/devices/{deviceId}/credentials", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zIotDevice),

  // Retiring keeps the record and its history but takes the device out of
  // service: its broker access is cut and it leaves every attention list and
  // picker. Reinstating returns an instrument as registered, since its
  // certificate is gone, and a phone straight to active.
  retireIotDevice: oc
    .route({ method: "POST", path: "/api/v1/devices/{deviceId}/retire", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zIotDevice),
  reinstateIotDevice: oc
    .route({ method: "POST", path: "/api/v1/devices/{deviceId}/reinstate", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zIotDevice),

  // Onboarding: bind the device to experiments and return the config to hand
  // to the hardware. An empty body re-issues the config without new bindings.
  onboardDevice: oc
    .route({ method: "POST", path: "/api/v1/devices/{deviceId}/onboard", successStatus: 200 })
    .input(zIotDevicePathParam.merge(zOnboardDeviceBody))
    .output(zDeviceOnboardingConfig),
  listDeviceExperiments: oc
    .route({ method: "GET", path: "/api/v1/devices/{deviceId}/experiments", successStatus: 200 })
    .input(zIotDevicePathParam)
    .output(zDeviceExperimentList),
  // The same resource through the warehouse's eyes: what the device's stored
  // rows claim it fed, windowed. Separate from the binding list above so a
  // cheap relationship read never waits on a warehouse scan.
  listDeviceObservedExperiments: oc
    .route({
      method: "GET",
      path: "/api/v1/devices/{deviceId}/experiments/observed",
      successStatus: 200,
    })
    .input(zObservedExperimentsQuery)
    .output(zDeviceObservedExperiments),
};
