import { Module } from "@nestjs/common";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { AwsAdapter } from "../common/modules/aws/aws.adapter";
import { AwsModule } from "../common/modules/aws/aws.module";
import { DatabricksAdapter } from "../common/modules/databricks/databricks.adapter";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { GithubAdapter } from "../common/modules/github/github.adapter";
import { GithubModule } from "../common/modules/github/github.module";
import { ServingStoreAdapter } from "../common/modules/serving-store/serving-store.adapter";
import { ServingStoreModule } from "../common/modules/serving-store/serving-store.module";
import type { Result } from "../common/utils/fp-utils";
import { ExperimentModule } from "../experiments/experiment.module";
import { NotificationModule } from "../notifications/notification.module";
import { SharingModule } from "../sharing/sharing.module";
import { WorkbookModule } from "../workbooks/workbook.module";
import { AmbyteSettingsImage } from "./application/services/ambyte-settings-image";
import { CalibrationFlagService } from "./application/services/calibration-flag.service";
import { CalibrationRunNotifier } from "./application/services/calibration-run-notifier";
import { CalibrationSubjectResolver } from "./application/services/calibration-subject-resolver";
import { CalibrationVersionResolver } from "./application/services/calibration-version-resolver";
import { DeviceDataSourceService } from "./application/services/device-data-source.service";
import { ReadableDeviceExperimentsService } from "./application/services/readable-device-experiments.service";
import { RunDeclaredInstruments } from "./application/services/run-declared-instruments";
import { AddIotDeviceGroupMembersUseCase } from "./application/use-cases/add-iot-device-group-members/add-iot-device-group-members";
import { ApproveCalibrationRunUseCase } from "./application/use-cases/approve-calibration-run/approve-calibration-run";
import { BulkRegisterIotDevicesUseCase } from "./application/use-cases/bulk-register-iot-devices/bulk-register-iot-devices";
import { CreateBenchInstrumentDeclarationUseCase } from "./application/use-cases/create-bench-instrument-declaration/create-bench-instrument-declaration";
import { CreateCalibrationDefinitionUseCase } from "./application/use-cases/create-calibration-definition/create-calibration-definition";
import { CreateCalibrationDraftUseCase } from "./application/use-cases/create-calibration-draft/create-calibration-draft";
import { CreateCalibrationRunUseCase } from "./application/use-cases/create-calibration-run/create-calibration-run";
import { CreateExternalCalibrationRunUseCase } from "./application/use-cases/create-external-calibration-run/create-external-calibration-run";
import { CreateIotDeviceGroupUseCase } from "./application/use-cases/create-iot-device-group/create-iot-device-group";
import { DeleteCalibrationDefinitionUseCase } from "./application/use-cases/delete-calibration-definition/delete-calibration-definition";
import { DeleteIotDeviceGroupUseCase } from "./application/use-cases/delete-iot-device-group/delete-iot-device-group";
import { DeleteIotDeviceUseCase } from "./application/use-cases/delete-iot-device/delete-iot-device";
import { DownloadIotFirmwareAssetUseCase } from "./application/use-cases/download-iot-firmware-asset/download-iot-firmware-asset";
import { EnsureMobileDeviceUseCase } from "./application/use-cases/ensure-mobile-device/ensure-mobile-device";
import { FinishDeviceCredentialsWriteUseCase } from "./application/use-cases/finish-device-credentials-write/finish-device-credentials-write";
import { FinishDeviceFlashUseCase } from "./application/use-cases/finish-device-flash/finish-device-flash";
import { GetActiveDeviceCalibrationUseCase } from "./application/use-cases/get-active-device-calibration/get-active-device-calibration";
import { GetBenchInstrumentDeclarationRevisionUseCase } from "./application/use-cases/get-bench-instrument-declaration-revision/get-bench-instrument-declaration-revision";
import { GetBenchInstrumentDeclarationUseCase } from "./application/use-cases/get-bench-instrument-declaration/get-bench-instrument-declaration";
import { GetCalibrationDefinitionRunChartUseCase } from "./application/use-cases/get-calibration-definition-run-chart/get-calibration-definition-run-chart";
import { GetCalibrationDefinitionVersionUseCase } from "./application/use-cases/get-calibration-definition-version/get-calibration-definition-version";
import { GetCalibrationDefinitionUseCase } from "./application/use-cases/get-calibration-definition/get-calibration-definition";
import { GetCalibrationRigDeclarationUseCase } from "./application/use-cases/get-calibration-rig-declaration/get-calibration-rig-declaration";
import { GetCalibrationRunUseCase } from "./application/use-cases/get-calibration-run/get-calibration-run";
import { GetCalibrationVersionForFirmwareUseCase } from "./application/use-cases/get-calibration-version-for-firmware/get-calibration-version-for-firmware";
import { GetDeviceBatteryUseCase } from "./application/use-cases/get-device-battery/get-device-battery";
import { GetDeviceFirmwareHistoryUseCase } from "./application/use-cases/get-device-firmware-history/get-device-firmware-history";
import { GetDeviceMeasurementsUseCase } from "./application/use-cases/get-device-measurements/get-device-measurements";
import { GetDeviceMonitoringUseCase } from "./application/use-cases/get-device-monitoring/get-device-monitoring";
import { GetDeviceObservedExperimentsUseCase } from "./application/use-cases/get-device-observed-experiments/get-device-observed-experiments";
import { GetDevicePayloadStatsUseCase } from "./application/use-cases/get-device-payload-stats/get-device-payload-stats";
import { GetDeviceSessionsUseCase } from "./application/use-cases/get-device-sessions/get-device-sessions";
import { GetDeviceThroughputUseCase } from "./application/use-cases/get-device-throughput/get-device-throughput";
import { GetExperimentDeviceSeriesUseCase } from "./application/use-cases/get-experiment-device-series/get-experiment-device-series";
import { GetIotCredentialsUseCase } from "./application/use-cases/get-iot-credentials/get-iot-credentials";
import { GetIotDeviceActivityUseCase } from "./application/use-cases/get-iot-device-activity/get-iot-device-activity";
import { GetIotDeviceFirmwareHistoryUseCase } from "./application/use-cases/get-iot-device-firmware-history/get-iot-device-firmware-history";
import { GetIotDeviceGroupMonitoringUseCase } from "./application/use-cases/get-iot-device-group-monitoring/get-iot-device-group-monitoring";
import { GetIotDeviceGroupUseCase } from "./application/use-cases/get-iot-device-group/get-iot-device-group";
import { GetIotDeviceUseCase } from "./application/use-cases/get-iot-device/get-iot-device";
import { GetIotFleetMonitoringUseCase } from "./application/use-cases/get-iot-fleet-monitoring/get-iot-fleet-monitoring";
import { GetRunDeviceCalibrationUseCase } from "./application/use-cases/get-run-device-calibration/get-run-device-calibration";
import { GetIotUploadUrlUseCase } from "./application/use-cases/get-upload-url/get-upload-url";
import { IssueIotCredentialsUseCase } from "./application/use-cases/issue-iot-credentials/issue-iot-credentials";
import { IssueIotDeviceGroupCredentialsUseCase } from "./application/use-cases/issue-iot-device-group-credentials/issue-iot-device-group-credentials";
import { IssueIotSettingsImageUseCase } from "./application/use-cases/issue-iot-settings-image/issue-iot-settings-image";
import { ListBenchInstrumentDeclarationsUseCase } from "./application/use-cases/list-bench-instrument-declarations/list-bench-instrument-declarations";
import { ListCalibrationDefinitionRunsUseCase } from "./application/use-cases/list-calibration-definition-runs/list-calibration-definition-runs";
import { ListCalibrationDefinitionVersionsUseCase } from "./application/use-cases/list-calibration-definition-versions/list-calibration-definition-versions";
import { ListCalibrationDefinitionsUseCase } from "./application/use-cases/list-calibration-definitions/list-calibration-definitions";
import { ListDeviceActionsUseCase } from "./application/use-cases/list-device-actions/list-device-actions";
import { ListDeviceCalibrationRunsUseCase } from "./application/use-cases/list-device-calibration-runs/list-device-calibration-runs";
import { ListDeviceCalibrationsUseCase } from "./application/use-cases/list-device-calibrations/list-device-calibrations";
import { ListDeviceExperimentsUseCase } from "./application/use-cases/list-device-experiments/list-device-experiments";
import { ListExperimentDevicesUseCase } from "./application/use-cases/list-experiment-devices/list-experiment-devices";
import { ListIotDeviceGroupLatestActionsUseCase } from "./application/use-cases/list-iot-device-group-latest-actions/list-iot-device-group-latest-actions";
import { ListIotDeviceGroupMembersUseCase } from "./application/use-cases/list-iot-device-group-members/list-iot-device-group-members";
import { ListIotDeviceGroupsUseCase } from "./application/use-cases/list-iot-device-groups/list-iot-device-groups";
import { ListIotDevicesUseCase } from "./application/use-cases/list-iot-devices/list-iot-devices";
import { ListIotFirmwareReleasesUseCase } from "./application/use-cases/list-iot-firmware-releases/list-iot-firmware-releases";
import { ListMyBenchInstrumentDeclarationsUseCase } from "./application/use-cases/list-my-bench-instrument-declarations/list-my-bench-instrument-declarations";
import { LookupIotDeviceUseCase } from "./application/use-cases/lookup-iot-device/lookup-iot-device";
import { OnboardDeviceUseCase } from "./application/use-cases/onboard-device/onboard-device";
import { OnboardIotDeviceGroupUseCase } from "./application/use-cases/onboard-iot-device-group/onboard-iot-device-group";
import { RegisterIotDeviceUseCase } from "./application/use-cases/register-iot-device/register-iot-device";
import { ReinstateIotDeviceUseCase } from "./application/use-cases/reinstate-iot-device/reinstate-iot-device";
import { RejectCalibrationRunUseCase } from "./application/use-cases/reject-calibration-run/reject-calibration-run";
import { ReleaseCalibrationDefinitionUseCase } from "./application/use-cases/release-calibration-definition/release-calibration-definition";
import { RemoveExperimentDeviceUseCase } from "./application/use-cases/remove-experiment-device/remove-experiment-device";
import { RemoveIotDeviceGroupMemberUseCase } from "./application/use-cases/remove-iot-device-group-member/remove-iot-device-group-member";
import { ReportDeviceCalibrationWriteUseCase } from "./application/use-cases/report-device-calibration-write/report-device-calibration-write";
import { RetireIotDeviceUseCase } from "./application/use-cases/retire-iot-device/retire-iot-device";
import { RevokeIotCredentialsUseCase } from "./application/use-cases/revoke-iot-credentials/revoke-iot-credentials";
import { RevokeIotDeviceGroupCredentialsUseCase } from "./application/use-cases/revoke-iot-device-group-credentials/revoke-iot-device-group-credentials";
import { RotateIotCredentialsUseCase } from "./application/use-cases/rotate-iot-credentials/rotate-iot-credentials";
import { RotateIotDeviceGroupCredentialsUseCase } from "./application/use-cases/rotate-iot-device-group-credentials/rotate-iot-device-group-credentials";
import { SetIotDeviceBenchReferenceUseCase } from "./application/use-cases/set-iot-device-bench-reference/set-iot-device-bench-reference";
import { StartDeviceCredentialsWriteUseCase } from "./application/use-cases/start-device-credentials-write/start-device-credentials-write";
import { StartDeviceFlashUseCase } from "./application/use-cases/start-device-flash/start-device-flash";
import { UpdateBenchInstrumentDeclarationUseCase } from "./application/use-cases/update-bench-instrument-declaration/update-bench-instrument-declaration";
import { UpdateCalibrationDefinitionUseCase } from "./application/use-cases/update-calibration-definition/update-calibration-definition";
import { UpdateIotDeviceGroupUseCase } from "./application/use-cases/update-iot-device-group/update-iot-device-group";
import { UpdateIotDeviceUseCase } from "./application/use-cases/update-iot-device/update-iot-device";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { AWS_PORT } from "./core/ports/aws.port";
import { IOT_DATABRICKS_PORT } from "./core/ports/databricks.port";
import { EXPERIMENT_DEVICE_CACHE } from "./core/ports/experiment-device-cache.port";
import type { ExperimentDeviceFacts } from "./core/ports/experiment-device-cache.port";
import { GITHUB_PORT } from "./core/ports/github.port";
import { GROUP_MONITORING_CACHE } from "./core/ports/group-monitoring-cache.port";
import { IOT_SERVING_STORE_PORT } from "./core/ports/serving-store.port";
import { ExperimentDeviceRepository } from "./core/repositories/experiment-device.repository";
import { IotBenchInstrumentDeclarationRepository } from "./core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "./core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "./core/repositories/iot-calibration-run.repository";
import { IotDeviceActionRepository } from "./core/repositories/iot-device-action.repository";
import { IotDeviceGroupRepository } from "./core/repositories/iot-device-group.repository";
import { IotDeviceRepository } from "./core/repositories/iot-device.repository";
import { DeviceSnapshotCache } from "./infrastructure/device-snapshot-cache";
import { GroupMonitoringCacheAdapter } from "./infrastructure/group-monitoring-cache.adapter";
import { ExperimentDeviceController } from "./presentation/experiment-device.controller";
import { IotBenchInstrumentDeclarationController } from "./presentation/iot-bench-instrument-declaration.controller";
import { IotCalibrationRunController } from "./presentation/iot-calibration-run.controller";
import { IotCalibrationController } from "./presentation/iot-calibration.controller";
import { IotDeviceActionController } from "./presentation/iot-device-action.controller";
import { IotDeviceGroupController } from "./presentation/iot-device-group.controller";
import { IotDeviceController } from "./presentation/iot-device.controller";
import { IotFirmwareController } from "./presentation/iot-firmware.controller";
import { IotSettingsImageController } from "./presentation/iot-settings-image.controller";
import { IotController } from "./presentation/iot.controller";

@Module({
  imports: [
    AwsModule,
    AnalyticsModule,
    DatabricksModule,
    ServingStoreModule,
    ExperimentModule,
    WorkbookModule,
    GithubModule,
    SharingModule,
    NotificationModule,
  ],
  controllers: [
    IotController,
    IotDeviceController,
    IotSettingsImageController,
    IotDeviceGroupController,
    ExperimentDeviceController,
    IotFirmwareController,
    IotCalibrationController,
    IotCalibrationRunController,
    IotDeviceActionController,
    IotBenchInstrumentDeclarationController,
  ],
  providers: [
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
    GetIotCredentialsUseCase,
    GetIotUploadUrlUseCase,
    RegisterIotDeviceUseCase,
    BulkRegisterIotDevicesUseCase,
    EnsureMobileDeviceUseCase,
    ListIotDevicesUseCase,
    GetIotDeviceUseCase,
    LookupIotDeviceUseCase,
    GetIotDeviceActivityUseCase,
    GetDeviceMonitoringUseCase,
    GetIotFleetMonitoringUseCase,
    GetDeviceMeasurementsUseCase,
    GetDeviceFirmwareHistoryUseCase,
    GetDeviceSessionsUseCase,
    GetDeviceThroughputUseCase,
    GetDeviceBatteryUseCase,
    GetDevicePayloadStatsUseCase,
    GetDeviceObservedExperimentsUseCase,
    UpdateIotDeviceUseCase,
    DeleteIotDeviceUseCase,
    IssueIotCredentialsUseCase,
    RevokeIotCredentialsUseCase,
    RetireIotDeviceUseCase,
    ReinstateIotDeviceUseCase,
    SetIotDeviceBenchReferenceUseCase,
    RotateIotCredentialsUseCase,
    OnboardDeviceUseCase,
    IssueIotSettingsImageUseCase,
    OnboardIotDeviceGroupUseCase,
    ListIotFirmwareReleasesUseCase,
    DownloadIotFirmwareAssetUseCase,
    GetIotDeviceFirmwareHistoryUseCase,
    IssueIotDeviceGroupCredentialsUseCase,
    RotateIotDeviceGroupCredentialsUseCase,
    RevokeIotDeviceGroupCredentialsUseCase,
    ListDeviceExperimentsUseCase,
    ListExperimentDevicesUseCase,
    GetExperimentDeviceSeriesUseCase,
    RemoveExperimentDeviceUseCase,
    CreateIotDeviceGroupUseCase,
    ListIotDeviceGroupsUseCase,
    GetIotDeviceGroupUseCase,
    GetIotDeviceGroupMonitoringUseCase,
    UpdateIotDeviceGroupUseCase,
    DeleteIotDeviceGroupUseCase,
    ListIotDeviceGroupMembersUseCase,
    ListIotDeviceGroupLatestActionsUseCase,
    AddIotDeviceGroupMembersUseCase,
    RemoveIotDeviceGroupMemberUseCase,
    CreateCalibrationDefinitionUseCase,
    ListCalibrationDefinitionsUseCase,
    GetCalibrationDefinitionUseCase,
    DeleteCalibrationDefinitionUseCase,
    UpdateCalibrationDefinitionUseCase,
    ReleaseCalibrationDefinitionUseCase,
    CreateCalibrationDraftUseCase,
    ListCalibrationDefinitionVersionsUseCase,
    GetCalibrationDefinitionVersionUseCase,
    GetCalibrationVersionForFirmwareUseCase,
    CreateCalibrationRunUseCase,
    CreateExternalCalibrationRunUseCase,
    ListDeviceCalibrationRunsUseCase,
    ListCalibrationDefinitionRunsUseCase,
    GetCalibrationDefinitionRunChartUseCase,
    GetCalibrationRunUseCase,
    GetRunDeviceCalibrationUseCase,
    ApproveCalibrationRunUseCase,
    RejectCalibrationRunUseCase,
    GetActiveDeviceCalibrationUseCase,
    ListDeviceCalibrationsUseCase,
    ReportDeviceCalibrationWriteUseCase,
    StartDeviceFlashUseCase,
    FinishDeviceFlashUseCase,
    StartDeviceCredentialsWriteUseCase,
    FinishDeviceCredentialsWriteUseCase,
    ListDeviceActionsUseCase,
    CalibrationFlagService,
    CreateBenchInstrumentDeclarationUseCase,
    UpdateBenchInstrumentDeclarationUseCase,
    ListBenchInstrumentDeclarationsUseCase,
    ListMyBenchInstrumentDeclarationsUseCase,
    GetBenchInstrumentDeclarationUseCase,
    GetBenchInstrumentDeclarationRevisionUseCase,
    GetCalibrationRigDeclarationUseCase,
    CalibrationRunNotifier,
    AmbyteSettingsImage,
    CalibrationSubjectResolver,
    CalibrationVersionResolver,
    RunDeclaredInstruments,
    DeviceDataSourceService,
    ReadableDeviceExperimentsService,
    IotDeviceRepository,
    IotDeviceGroupRepository,
    ExperimentDeviceRepository,
    IotCalibrationDefinitionRepository,
    IotCalibrationRunRepository,
    IotDeviceActionRepository,
    SignedInUserThrottlerGuard,
    IotBenchInstrumentDeclarationRepository,
    {
      provide: AWS_PORT,
      useExisting: AwsAdapter,
    },
    {
      provide: GITHUB_PORT,
      useExisting: GithubAdapter,
    },
    {
      provide: GROUP_MONITORING_CACHE,
      useClass: GroupMonitoringCacheAdapter,
    },
    {
      provide: EXPERIMENT_DEVICE_CACHE,
      useFactory: () =>
        new DeviceSnapshotCache<Result<ExperimentDeviceFacts>>(
          (facts) =>
            facts.isSuccess() && facts.value.publishers !== null && facts.value.stats !== null,
        ),
    },
    {
      provide: IOT_DATABRICKS_PORT,
      useExisting: DatabricksAdapter,
    },
    {
      provide: IOT_SERVING_STORE_PORT,
      useExisting: ServingStoreAdapter,
    },
  ],
  // Exported for the organization showcase, scoped by the shared read predicate.
  exports: [
    ListIotDevicesUseCase,
    IotDeviceRepository,
    IotDeviceGroupRepository,
    IotCalibrationDefinitionRepository,
  ],
})
export class IotModule {}
