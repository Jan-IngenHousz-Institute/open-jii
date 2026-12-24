import { agentWriteContract } from "./domains/agent-write/agent-write.contract.ts";
import { experimentContributorsContract } from "./domains/experiment/contributors/experiment-contributors.contract.ts";
import { experimentDashboardsContract } from "./domains/experiment/dashboards/experiment-dashboards.contract.ts";
import { experimentDataAnnotationsContract } from "./domains/experiment/data-annotations/experiment-data-annotations.contract.ts";
import { experimentDataContract } from "./domains/experiment/data/experiment-data.contract.ts";
import { experimentDevicesContract } from "./domains/experiment/devices/experiment-devices.contract.ts";
import { experimentContract } from "./domains/experiment/experiment.contract.ts";
import { experimentExportsContract } from "./domains/experiment/exports/experiment-exports.contract.ts";
import { experimentFlowsContract } from "./domains/experiment/flows/experiment-flows.contract.ts";
import { experimentJoinCodesContract } from "./domains/experiment/join-codes/experiment-join-codes.contract.ts";
import { experimentJoinRequestsContract } from "./domains/experiment/join-requests/experiment-join-requests.contract.ts";
import { experimentLocationsContract } from "./domains/experiment/locations/experiment-locations.contract.ts";
import { experimentMetadataContract } from "./domains/experiment/metadata/experiment-metadata.contract.ts";
import { experimentProjectTransferWebhookContract } from "./domains/experiment/project-transfer-webhook/experiment-project-transfer-webhook.contract.ts";
import { experimentTransferRequestsContract } from "./domains/experiment/transfer-requests/experiment-transfer-requests.contract.ts";
import { experimentUploadsContract } from "./domains/experiment/uploads/experiment-uploads.contract.ts";
import { experimentVisualizationsContract } from "./domains/experiment/visualizations/experiment-visualizations.contract.ts";
import { experimentWorkbooksContract } from "./domains/experiment/workbooks/experiment-workbooks.contract.ts";
import { healthContract } from "./domains/health/health.contract.ts";
import { iotCalibrationContract } from "./domains/iot/calibration/iot-calibration.contract.ts";
import { iotDeviceActionContract } from "./domains/iot/device-action/iot-device-action.contract.ts";
import { iotDeviceGroupContract } from "./domains/iot/device-group/iot-device-group.contract.ts";
import { iotFirmwareContract } from "./domains/iot/firmware/iot-firmware.contract.ts";
import { iotContract } from "./domains/iot/iot.contract.ts";
import { macroContract } from "./domains/macro/macro.contract.ts";
import { metricsContract } from "./domains/metrics/metrics.contract.ts";
import { newsletterContract } from "./domains/newsletter/newsletter.contract.ts";
import { notificationContract } from "./domains/notification/notification.contract.ts";
import { organizationJoinRequestsContract } from "./domains/organization/join-requests/organization-join-requests.contract.ts";
import { organizationContract } from "./domains/organization/organization.contract.ts";
import { protocolContract } from "./domains/protocol/protocol.contract.ts";
import { searchContract } from "./domains/search/search.contract.ts";
import { sharingContract } from "./domains/sharing/sharing.contract.ts";
import { sharingTransferAdminContract } from "./domains/sharing/transfer-admin/sharing-transfer-admin.contract.ts";
import { sharingTransferOrgContract } from "./domains/sharing/transfer-org/sharing-transfer-org.contract.ts";
import { userContract } from "./domains/user/user.contract.ts";
import { visitContract } from "./domains/visit/visit.contract.ts";
import { workbookContract } from "./domains/workbook/workbook.contract.ts";

// Aggregate oRPC contract router mirroring the ts-rest `contract` shape so the
// frontend clients call `orpc.<domain>.<endpoint>` exactly as they did with
// ts-rest. Each domain is flat; the experiment domain merges its sub-contracts.
// `uploadData` is intentionally absent (it is a native streaming endpoint).
export const contract = {
  experiments: {
    ...experimentContract,
    ...experimentDataContract,
    ...experimentExportsContract,
    ...experimentUploadsContract,
    ...experimentDataAnnotationsContract,
    ...experimentLocationsContract,
    ...experimentContributorsContract,
    ...experimentDevicesContract,
    ...experimentMetadataContract,
    ...experimentFlowsContract,
    ...experimentWorkbooksContract,
    ...experimentDashboardsContract,
    ...experimentVisualizationsContract,
    ...experimentJoinRequestsContract,
    ...experimentJoinCodesContract,
    ...experimentTransferRequestsContract,
    ...experimentProjectTransferWebhookContract,
  },
  health: healthContract,
  iot: {
    ...iotContract,
    ...iotDeviceGroupContract,
    ...iotFirmwareContract,
    ...iotCalibrationContract,
    ...iotDeviceActionContract,
  },
  macros: macroContract,
  metrics: metricsContract,
  newsletter: newsletterContract,
  notifications: notificationContract,
  organizations: { ...organizationContract, ...organizationJoinRequestsContract },
  protocols: protocolContract,
  search: searchContract,
  sharing: { ...sharingContract, ...sharingTransferAdminContract, ...sharingTransferOrgContract },
  users: userContract,
  visits: visitContract,
  workbooks: workbookContract,
  agentWrites: agentWriteContract,
};
