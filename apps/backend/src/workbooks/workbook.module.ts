import { Module } from "@nestjs/common";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { MacroModule } from "../macros/macro.module";
import { MetricsModule } from "../metrics/metrics.module";
import { NotificationModule } from "../notifications/notification.module";
import { ProtocolRepository } from "../protocols/core/repositories/protocol.repository";
import { SharingModule } from "../sharing/sharing.module";
import { CreateWorkbookUseCase } from "./application/use-cases/create-workbook/create-workbook";
import { DeleteWorkbookUseCase } from "./application/use-cases/delete-workbook/delete-workbook";
import { GetWorkbookVersionUseCase } from "./application/use-cases/get-workbook-version/get-workbook-version";
import { GetWorkbookUseCase } from "./application/use-cases/get-workbook/get-workbook";
import { IsWorkbookUpgradableUseCase } from "./application/use-cases/is-workbook-upgradable/is-workbook-upgradable";
import { ListWorkbookVersionsUseCase } from "./application/use-cases/list-workbook-versions/list-workbook-versions";
import { ListWorkbooksUseCase } from "./application/use-cases/list-workbooks/list-workbooks";
import { PublishIfDriftedUseCase } from "./application/use-cases/publish-if-drifted/publish-if-drifted";
import { PublishVersionUseCase } from "./application/use-cases/publish-version/publish-version";
import { UpdateWorkbookUseCase } from "./application/use-cases/update-workbook/update-workbook";
import { ValidateWorkbookDraftUseCase } from "./application/use-cases/validate-workbook-draft/validate-workbook-draft";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { WorkbookVersionRepository } from "./core/repositories/workbook-version.repository";
import { WorkbookRepository } from "./core/repositories/workbook.repository";
import { WorkbookController } from "./presentation/workbook.controller";

@Module({
  imports: [AnalyticsModule, MetricsModule, MacroModule, SharingModule, NotificationModule],
  controllers: [WorkbookController],
  providers: [
    { provide: ANALYTICS_PORT, useExisting: AnalyticsAdapter },
    WorkbookRepository,
    WorkbookVersionRepository,
    ProtocolRepository,
    CreateWorkbookUseCase,
    GetWorkbookUseCase,
    ListWorkbooksUseCase,
    UpdateWorkbookUseCase,
    ValidateWorkbookDraftUseCase,
    DeleteWorkbookUseCase,
    PublishVersionUseCase,
    PublishIfDriftedUseCase,
    ListWorkbookVersionsUseCase,
    GetWorkbookVersionUseCase,
    IsWorkbookUpgradableUseCase,
  ],
  exports: [
    ListWorkbooksUseCase,
    WorkbookRepository,
    GetWorkbookUseCase,
    WorkbookVersionRepository,
    PublishVersionUseCase,
    PublishIfDriftedUseCase,
    IsWorkbookUpgradableUseCase,
  ],
})
export class WorkbookModule {}
