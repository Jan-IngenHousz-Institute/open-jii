import { experimentContributorsContract } from "./domains/experiment/contributors/experiment-contributors.contract.js";
import { experimentDashboardsContract } from "./domains/experiment/dashboards/experiment-dashboards.contract.js";
import { experimentDataAnnotationsContract } from "./domains/experiment/data-annotations/experiment-data-annotations.contract.js";
import { experimentDataContract } from "./domains/experiment/data/experiment-data.contract.js";
import { experimentDevicesContract } from "./domains/experiment/devices/experiment-devices.contract.js";
import { experimentContract } from "./domains/experiment/experiment.contract.js";
import { experimentExportsContract } from "./domains/experiment/exports/experiment-exports.contract.js";
import { experimentFlowsContract } from "./domains/experiment/flows/experiment-flows.contract.js";
import { experimentJoinCodesContract } from "./domains/experiment/join-codes/experiment-join-codes.contract.js";
import { experimentJoinRequestsContract } from "./domains/experiment/join-requests/experiment-join-requests.contract.js";
import { experimentLocationsContract } from "./domains/experiment/locations/experiment-locations.contract.js";
import { experimentMetadataContract } from "./domains/experiment/metadata/experiment-metadata.contract.js";
import { experimentProjectTransferWebhookContract } from "./domains/experiment/project-transfer-webhook/experiment-project-transfer-webhook.contract.js";
import { experimentTransferRequestsContract } from "./domains/experiment/transfer-requests/experiment-transfer-requests.contract.js";
import { experimentUploadsContract } from "./domains/experiment/uploads/experiment-uploads.contract.js";
import { experimentVisualizationsContract } from "./domains/experiment/visualizations/experiment-visualizations.contract.js";
import { experimentWorkbooksContract } from "./domains/experiment/workbooks/experiment-workbooks.contract.js";
import { healthContract } from "./domains/health/health.contract.js";
import { iotCalibrationContract } from "./domains/iot/calibration/iot-calibration.contract.js";
import { iotDeviceGroupContract } from "./domains/iot/device-group/iot-device-group.contract.js";
import { iotFirmwareContract } from "./domains/iot/firmware/iot-firmware.contract.js";
import { iotContract } from "./domains/iot/iot.contract.js";
import { macroContract } from "./domains/macro/macro.contract.js";
import { metricsContract } from "./domains/metrics/metrics.contract.js";
import { newsletterContract } from "./domains/newsletter/newsletter.contract.js";
import { notificationContract } from "./domains/notification/notification.contract.js";
import { organizationJoinRequestsContract } from "./domains/organization/join-requests/organization-join-requests.contract.js";
import { organizationContract } from "./domains/organization/organization.contract.js";
import { protocolContract } from "./domains/protocol/protocol.contract.js";
import { searchContract } from "./domains/search/search.contract.js";
import { sharingContract } from "./domains/sharing/sharing.contract.js";
import { sharingTransferAdminContract } from "./domains/sharing/transfer-admin/sharing-transfer-admin.contract.js";
import { sharingTransferOrgContract } from "./domains/sharing/transfer-org/sharing-transfer-org.contract.js";
import { userContract } from "./domains/user/user.contract.js";
import { visitContract } from "./domains/visit/visit.contract.js";
import { workbookContract } from "./domains/workbook/workbook.contract.js";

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
};
