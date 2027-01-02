import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { forwardRef, Module } from "@nestjs/common";
import type { Cache } from "cache-manager";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
// Adapters & External Modules
import { AwsAdapter } from "../common/modules/aws/aws.adapter";
import { AwsModule } from "../common/modules/aws/aws.module";
import { CacheAdapter } from "../common/modules/cache/cache.adapter";
import { CacheModule } from "../common/modules/cache/cache.module";
import { DatabricksAdapter } from "../common/modules/databricks/databricks.adapter";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { ServingStoreAdapter } from "../common/modules/serving-store/serving-store.adapter";
import { ServingStoreModule } from "../common/modules/serving-store/serving-store.module";
import { CreateMacroUseCase } from "../macros/application/use-cases/create-macro/create-macro";
import { MacroModule } from "../macros/macro.module";
import { MetricsModule } from "../metrics/metrics.module";
import { NotificationModule } from "../notifications/notification.module";
import { CreateProtocolUseCase } from "../protocols/application/use-cases/create-protocol/create-protocol";
import { ProtocolRepository } from "../protocols/core/repositories/protocol.repository";
import { SharingModule } from "../sharing/sharing.module";
import { UserModule } from "../users/user.module";
import { WorkbookModule } from "../workbooks/workbook.module";
import { AnnotationMergerService } from "./application/services/annotation-merger.service";
// Services
import { AnnotationsOutboxService } from "./application/services/annotations-outbox.service";
import { ContributorAnonymizerService } from "./application/services/contributor-anonymizer.service";
import { ContributorsOutboxService } from "./application/services/contributors-outbox.service";
import { CustomMetadataService } from "./application/services/custom-metadata.service";
import { DevicesOutboxService } from "./application/services/devices-outbox.service";
import { EmbargoProcessorService } from "./application/services/embargo-processor.service";
import { ExperimentDataOutboxMetricsService } from "./application/services/experiment-data-outbox-metrics.service";
import { ExperimentDataOutboxWorker } from "./application/services/experiment-data-outbox.worker";
import { ExperimentDataSourceService } from "./application/services/experiment-data-source.service";
import { ExperimentStoreReadsService } from "./application/services/experiment-store-reads.service";
import { ExperimentTableChangesService } from "./application/services/experiment-table-changes.service";
import { ExperimentWarehouseReadsService } from "./application/services/experiment-warehouse-reads.service";
import { ExportAnonymityPolicy } from "./application/services/export-anonymity-policy.service";
import { ExportRunReconcilerService } from "./application/services/export-run-reconciler.service";
import { MetadataSheetsOutboxService } from "./application/services/metadata-sheets-outbox.service";
import { MultipartUploadService } from "./application/services/multipart-upload.service";
import { NumberAnswersService } from "./application/services/number-answers.service";
import { UploadRunReconcilerService } from "./application/services/upload-run-reconciler.service";
import { AttachWorkbookUseCase } from "./application/use-cases/attach-workbook/attach-workbook";
// Use Cases
import { CreateExperimentUseCase } from "./application/use-cases/create-experiment/create-experiment";
import { DeleteExperimentUseCase } from "./application/use-cases/delete-experiment/delete-experiment";
import { DetachWorkbookUseCase } from "./application/use-cases/detach-workbook/detach-workbook";
import { CreateExperimentDashboardUseCase } from "./application/use-cases/experiment-dashboards/create-experiment-dashboard";
import { DeleteExperimentDashboardUseCase } from "./application/use-cases/experiment-dashboards/delete-experiment-dashboard";
import { GetExperimentDashboardUseCase } from "./application/use-cases/experiment-dashboards/get-experiment-dashboard";
import { ListExperimentDashboardsUseCase } from "./application/use-cases/experiment-dashboards/list-experiment-dashboards";
import { UpdateExperimentDashboardUseCase } from "./application/use-cases/experiment-dashboards/update-experiment-dashboard";
import { AddAnnotationsUseCase } from "./application/use-cases/experiment-data-annotations/add-annotations/add-annotations";
import { DeleteAnnotationsUseCase } from "./application/use-cases/experiment-data-annotations/delete-annotations/delete-annotations";
import { UpdateAnnotationUseCase } from "./application/use-cases/experiment-data-annotations/update-annotation/update-annotation";
import { GetExportDownloadLinksUseCase } from "./application/use-cases/experiment-data-exports/get-export-download-links";
import { InitiateExportUseCase } from "./application/use-cases/experiment-data-exports/initiate-export";
import { ListExportsUseCase } from "./application/use-cases/experiment-data-exports/list-exports";
import { ListUploadsUseCase } from "./application/use-cases/experiment-data-uploads/list-uploads";
import { UploadDataUseCase } from "./application/use-cases/experiment-data-uploads/upload-data";
import { GetDistinctColumnValuesUseCase } from "./application/use-cases/experiment-data/get-distinct-column-values";
import { GetExperimentDataUseCase } from "./application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "./application/use-cases/experiment-data/get-experiment-table-columns";
import { GetExperimentTablesUseCase } from "./application/use-cases/experiment-data/get-experiment-tables";
import { ReadAgentExperimentDataUseCase } from "./application/use-cases/experiment-data/read-agent-experiment-data";
import { WatchExperimentTablesUseCase } from "./application/use-cases/experiment-data/watch-experiment-tables";
import { CreateJoinCodeUseCase } from "./application/use-cases/experiment-join-codes/create-join-code";
import { GetJoinCodeUseCase } from "./application/use-cases/experiment-join-codes/get-join-code";
import { RedeemJoinCodeUseCase } from "./application/use-cases/experiment-join-codes/redeem-join-code";
import { ResolveJoinCodeUseCase } from "./application/use-cases/experiment-join-codes/resolve-join-code";
import { RevokeJoinCodeUseCase } from "./application/use-cases/experiment-join-codes/revoke-join-code";
import { ApproveJoinRequestUseCase } from "./application/use-cases/experiment-join-requests/approve-join-request";
import { CancelJoinRequestUseCase } from "./application/use-cases/experiment-join-requests/cancel-join-request";
import { GetMyJoinRequestUseCase } from "./application/use-cases/experiment-join-requests/get-my-join-request";
import { ListExperimentJoinRequestsUseCase } from "./application/use-cases/experiment-join-requests/list-experiment-join-requests";
import { RejectJoinRequestUseCase } from "./application/use-cases/experiment-join-requests/reject-join-request";
import { RequestJoinExperimentUseCase } from "./application/use-cases/experiment-join-requests/request-join-experiment";
import { AddExperimentLocationsUseCase } from "./application/use-cases/experiment-locations/add-experiment-locations";
import { GeocodeLocationUseCase } from "./application/use-cases/experiment-locations/geocode-location";
import { GetExperimentLocationsUseCase } from "./application/use-cases/experiment-locations/get-experiment-locations";
import { SearchPlacesUseCase } from "./application/use-cases/experiment-locations/search-places";
import { UpdateExperimentLocationsUseCase } from "./application/use-cases/experiment-locations/update-experiment-locations";
import { CreateExperimentMetadataUseCase } from "./application/use-cases/experiment-metadata/create-experiment-metadata";
import { DeleteExperimentMetadataUseCase } from "./application/use-cases/experiment-metadata/delete-experiment-metadata";
import { GetExperimentMetadataUseCase } from "./application/use-cases/experiment-metadata/get-experiment-metadata";
import { UpdateExperimentMetadataUseCase } from "./application/use-cases/experiment-metadata/update-experiment-metadata";
import { CreateExperimentVisualizationUseCase } from "./application/use-cases/experiment-visualizations/create-experiment-visualization";
import { DeleteExperimentVisualizationUseCase } from "./application/use-cases/experiment-visualizations/delete-experiment-visualization";
import { GetExperimentVisualizationUseCase } from "./application/use-cases/experiment-visualizations/get-experiment-visualization";
import { ListExperimentVisualizationsUseCase } from "./application/use-cases/experiment-visualizations/list-experiment-visualizations";
import { UpdateExperimentVisualizationUseCase } from "./application/use-cases/experiment-visualizations/update-experiment-visualization";
import { CreateFlowUseCase } from "./application/use-cases/flows/create-flow";
import { GetFlowUseCase } from "./application/use-cases/flows/get-flow";
import { UpdateFlowUseCase } from "./application/use-cases/flows/update-flow";
import { GetExperimentAccessUseCase } from "./application/use-cases/get-experiment-access/get-experiment-access";
import { GetExperimentUseCase } from "./application/use-cases/get-experiment/get-experiment";
import { ListExperimentContributorsUseCase } from "./application/use-cases/list-experiment-contributors/list-experiment-contributors";
import { ListExperimentsUseCase } from "./application/use-cases/list-experiments/list-experiments";
import { ListHomeExperimentsUseCase } from "./application/use-cases/list-home-experiments/list-home-experiments";
import { CreateTransferRequestUseCase } from "./application/use-cases/project-transfer-requests/create-transfer-request/create-transfer-request";
import { ListTransferRequestsUseCase } from "./application/use-cases/project-transfer-requests/list-transfer-requests/list-transfer-requests";
import { ExecuteProjectTransferUseCase } from "./application/use-cases/project-transfer/execute-project-transfer";
import { SetWorkbookVersionUseCase } from "./application/use-cases/set-workbook-version/set-workbook-version";
import { UpdateExperimentUseCase } from "./application/use-cases/update-experiment/update-experiment";
import { UpgradeWorkbookVersionUseCase } from "./application/use-cases/upgrade-workbook-version/upgrade-workbook-version";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
// Ports
import { AWS_PORT } from "./core/ports/aws.port";
import { CACHE_PORT, SCHEMA_CACHE_PORT } from "./core/ports/cache.port";
import { DATABRICKS_PORT } from "./core/ports/databricks.port";
import { EXPERIMENT_METRICS_PORT } from "./core/ports/metrics.port";
import { SERVING_STORE_PORT } from "./core/ports/serving-store.port";
// Repositories
import { ContributorProfilesWarehouseRepository } from "./core/repositories/contributor-profiles-warehouse.repository";
import { DeviceRegistryWarehouseRepository } from "./core/repositories/device-registry-warehouse.repository";
import { ExperimentAnnotationsWarehouseRepository } from "./core/repositories/experiment-annotations-warehouse.repository";
import { ExperimentAnnotationsRepository } from "./core/repositories/experiment-annotations.repository";
import { ExperimentDashboardRepository } from "./core/repositories/experiment-dashboard.repository";
import { ExperimentDataExportsRepository } from "./core/repositories/experiment-data-exports.repository";
import { ExperimentDataOutboxRepository } from "./core/repositories/experiment-data-outbox.repository";
import { ExperimentDataUploadsRepository } from "./core/repositories/experiment-data-uploads.repository";
// Repositories
import { ExperimentDataRepository } from "./core/repositories/experiment-data.repository";
import { ExperimentDeviceRegistryRepository } from "./core/repositories/experiment-device-registry.repository";
import { ExperimentJoinCodeRepository } from "./core/repositories/experiment-join-code.repository";
import { ExperimentJoinRequestRepository } from "./core/repositories/experiment-join-request.repository";
import { LocationRepository } from "./core/repositories/experiment-location.repository";
import { ExperimentMetadataWarehouseRepository } from "./core/repositories/experiment-metadata-warehouse.repository";
import { ExperimentMetadataRepository } from "./core/repositories/experiment-metadata.repository";
import { ExperimentVisualizationRepository } from "./core/repositories/experiment-visualization.repository";
import { ExperimentRepository } from "./core/repositories/experiment.repository";
import { FlowRepository } from "./core/repositories/flow.repository";
import { ProjectTransferRequestsRepository } from "./core/repositories/project-transfer-requests.repository";
import { ExperimentContributorsController } from "./presentation/experiment-contributors.controller";
import { ExperimentDashboardsController } from "./presentation/experiment-dashboards.controller";
// Controllers
import { ExperimentDataAnnotationsController } from "./presentation/experiment-data-annotations.controller";
import { ExperimentDataExportsController } from "./presentation/experiment-data-exports.controller";
import { ExperimentDataUploadsController } from "./presentation/experiment-data-uploads.controller";
import { ExperimentDataController } from "./presentation/experiment-data.controller";
import { ExperimentDataTools } from "./presentation/experiment-data.tools";
import { ExperimentFlowsController } from "./presentation/experiment-flows.controller";
import { ExperimentJoinCodeRedemptionController } from "./presentation/experiment-join-code-redemption.controller";
import { ExperimentJoinCodesController } from "./presentation/experiment-join-codes.controller";
import { ExperimentJoinRequestsController } from "./presentation/experiment-join-requests.controller";
import { ExperimentLocationsController } from "./presentation/experiment-locations.controller";
import { ExperimentMetadataController } from "./presentation/experiment-metadata.controller";
import { ExperimentVisualizationsController } from "./presentation/experiment-visualizations.controller";
import { ExperimentWorkbooksController } from "./presentation/experiment-workbooks.controller";
import { ExperimentController } from "./presentation/experiment.controller";
import { ExperimentTools } from "./presentation/experiment.tools";
import { MeasurementTools } from "./presentation/measurement-operations";
import { ProjectTransferRequestsController } from "./presentation/project-transfer-requests.controller";
import { ProjectTransferWebhookController } from "./presentation/project-transfer-webhook.controller";

@Module({
  imports: [
    MetricsModule,
    CacheModule,
    DatabricksModule,
    ServingStoreModule,
    AwsModule,
    AnalyticsModule,
    NotificationModule,
    forwardRef(() => UserModule),
    MacroModule,
    WorkbookModule,
    SharingModule,
  ],
  controllers: [
    ExperimentController,
    ExperimentDataController,
    ExperimentDataExportsController,
    ExperimentFlowsController,
    ExperimentWorkbooksController,
    ExperimentContributorsController,
    ExperimentJoinRequestsController,
    ExperimentJoinCodesController,
    ExperimentJoinCodeRedemptionController,
    ExperimentMetadataController,
    ExperimentVisualizationsController,
    ExperimentDashboardsController,
    ExperimentLocationsController,
    ExperimentDataAnnotationsController,
    ExperimentDataUploadsController,
    ProjectTransferRequestsController,
    ProjectTransferWebhookController,
  ],
  providers: [
    // Port implementations
    {
      provide: DATABRICKS_PORT,
      useExisting: DatabricksAdapter,
    },
    {
      provide: SERVING_STORE_PORT,
      useExisting: ServingStoreAdapter,
    },
    {
      provide: AWS_PORT,
      useExisting: AwsAdapter,
    },
    {
      provide: EXPERIMENT_METRICS_PORT,
      useExisting: AwsAdapter,
    },
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
    {
      provide: CACHE_PORT,
      // Table metadata is read before every statement and polled by open
      // experiment pages. Past fifteen seconds the last snapshot is served
      // while a fresh one loads behind it, so a poll of the warehouse sees new
      // rows one interval later, but no read waits seconds on the metadata
      // statement. A store listing reloads the snapshot instead.
      useFactory: (cache: Cache) =>
        new CacheAdapter(cache, {
          prefix: "experiment:",
          ttlMs: 15 * 1000,
          staleMs: 10 * 60 * 1000,
        }),
      inject: [CACHE_MANAGER],
    },
    {
      provide: SCHEMA_CACHE_PORT,
      // A view's columns change only when infrastructure redefines it; an hour
      // keeps the lookup off nearly every read.
      useFactory: (cache: Cache) =>
        new CacheAdapter(cache, { prefix: "experiment-schema:", ttlMs: 60 * 60 * 1000 }),
      inject: [CACHE_MANAGER],
    },

    // Repositories
    ExperimentRepository,
    ExperimentJoinRequestRepository,
    ExperimentJoinCodeRepository,
    ExperimentMetadataWarehouseRepository,
    ExperimentMetadataRepository,
    ExperimentDataOutboxRepository,
    ExperimentAnnotationsWarehouseRepository,
    ExperimentAnnotationsRepository,
    ExperimentVisualizationRepository,
    ExperimentDashboardRepository,
    ExperimentDataRepository,
    ExperimentDeviceRegistryRepository,
    ContributorProfilesWarehouseRepository,
    DeviceRegistryWarehouseRepository,
    ExperimentDataExportsRepository,
    ExperimentDataUploadsRepository,
    FlowRepository,
    LocationRepository,
    ProjectTransferRequestsRepository,

    // External domain repositories (for project transfer)
    ProtocolRepository,

    // External domain use cases (for project transfer)
    CreateProtocolUseCase,
    CreateMacroUseCase,

    // Services
    EmbargoProcessorService,
    ExperimentDataOutboxWorker,
    AnnotationsOutboxService,
    MetadataSheetsOutboxService,
    ContributorsOutboxService,
    DevicesOutboxService,
    ExperimentDataOutboxMetricsService,
    AnnotationMergerService,
    ExportRunReconcilerService,
    ExportAnonymityPolicy,
    ContributorAnonymizerService,
    ExperimentDataSourceService,
    NumberAnswersService,
    CustomMetadataService,
    ExperimentWarehouseReadsService,
    ExperimentStoreReadsService,
    ExperimentTableChangesService,
    MultipartUploadService,
    UploadRunReconcilerService,

    // General experiment use cases
    ExperimentTools,
    MeasurementTools,
    CreateExperimentUseCase,
    GetExperimentUseCase,
    GetExperimentAccessUseCase,
    ListExperimentsUseCase,
    ListHomeExperimentsUseCase,
    UpdateExperimentUseCase,
    DeleteExperimentUseCase,

    // Experiment data use cases
    ExperimentDataTools,
    ReadAgentExperimentDataUseCase,
    GetExperimentDataUseCase,
    GetExperimentTablesUseCase,
    WatchExperimentTablesUseCase,
    GetDistinctColumnValuesUseCase,
    GetExperimentTableColumnsUseCase,
    UploadDataUseCase,
    ListUploadsUseCase,
    InitiateExportUseCase,
    ListExportsUseCase,
    GetExportDownloadLinksUseCase,

    ListExperimentContributorsUseCase,

    // Experiment join request use cases
    RequestJoinExperimentUseCase,
    ListExperimentJoinRequestsUseCase,
    GetMyJoinRequestUseCase,
    ApproveJoinRequestUseCase,
    RejectJoinRequestUseCase,
    CancelJoinRequestUseCase,

    // Experiment join code use cases
    GetJoinCodeUseCase,
    CreateJoinCodeUseCase,
    RevokeJoinCodeUseCase,
    ResolveJoinCodeUseCase,
    RedeemJoinCodeUseCase,
    SignedInUserThrottlerGuard,

    // Experiment location use cases
    GetExperimentLocationsUseCase,
    AddExperimentLocationsUseCase,
    UpdateExperimentLocationsUseCase,
    SearchPlacesUseCase,
    GeocodeLocationUseCase,

    // Experiment visualization use cases
    ListExperimentVisualizationsUseCase,
    CreateExperimentVisualizationUseCase,
    GetExperimentVisualizationUseCase,
    UpdateExperimentVisualizationUseCase,
    DeleteExperimentVisualizationUseCase,

    // Experiment dashboard use cases
    ListExperimentDashboardsUseCase,
    CreateExperimentDashboardUseCase,
    GetExperimentDashboardUseCase,
    UpdateExperimentDashboardUseCase,
    DeleteExperimentDashboardUseCase,

    // Flow use cases
    GetFlowUseCase,
    CreateFlowUseCase,
    UpdateFlowUseCase,

    // Workbook attachment use cases
    AttachWorkbookUseCase,
    DetachWorkbookUseCase,
    UpgradeWorkbookVersionUseCase,
    SetWorkbookVersionUseCase,

    // Experiment data annotation use cases
    AddAnnotationsUseCase,
    UpdateAnnotationUseCase,
    DeleteAnnotationsUseCase,

    // Project transfer request use cases
    CreateTransferRequestUseCase,
    ListTransferRequestsUseCase,

    // Project transfer webhook use case
    ExecuteProjectTransferUseCase,
    // Experiment metadata use cases
    GetExperimentMetadataUseCase,
    CreateExperimentMetadataUseCase,
    UpdateExperimentMetadataUseCase,
    DeleteExperimentMetadataUseCase,
  ],
  exports: [
    ExperimentDataSourceService,
    WatchExperimentTablesUseCase,
    ReadAgentExperimentDataUseCase,
    ListExperimentsUseCase,
    ExperimentRepository,
    GetExperimentAccessUseCase,
    ExperimentDashboardRepository,
    ExperimentVisualizationRepository,
    ExperimentAnnotationsRepository,
    ExperimentDataOutboxRepository,
    ExperimentDataOutboxWorker,
  ],
})
export class ExperimentModule {}
