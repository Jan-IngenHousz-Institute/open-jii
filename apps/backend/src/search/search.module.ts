import { Module } from "@nestjs/common";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { ExperimentModule } from "../experiments/experiment.module";
import { IotModule } from "../iot/iot.module";
import { MacroModule } from "../macros/macro.module";
import { OrganizationModule } from "../organizations/organization.module";
import { ProtocolModule } from "../protocols/protocol.module";
import { WorkbookModule } from "../workbooks/workbook.module";
import { FetchItemUseCase } from "./application/use-cases/fetch-item/fetch-item";
import { GlobalSearchUseCase } from "./application/use-cases/global-search/global-search";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { GlobalSearchRepository } from "./core/repositories/global-search.repository";
import { FetchTools } from "./presentation/fetch.tools";
import { LegacyListController } from "./presentation/legacy-list.controller";
import { ResourceListService } from "./presentation/resource-list.service";
import { SearchController } from "./presentation/search.controller";
import { SearchTools } from "./presentation/search.tools";

@Module({
  // Imported modules export the repositories search composes and the use cases fetch reads through.
  imports: [
    AnalyticsModule,
    ExperimentModule,
    ProtocolModule,
    MacroModule,
    WorkbookModule,
    IotModule,
    OrganizationModule,
  ],
  controllers: [SearchController, LegacyListController],
  providers: [
    GlobalSearchRepository,
    ResourceListService,
    GlobalSearchUseCase,
    FetchItemUseCase,
    SearchTools,
    FetchTools,
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
  ],
  exports: [FetchItemUseCase],
})
export class SearchModule {}
