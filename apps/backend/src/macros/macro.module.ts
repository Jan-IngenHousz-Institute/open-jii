import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Module } from "@nestjs/common";
import type { Cache } from "cache-manager";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
// Adapters
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { AwsAdapter } from "../common/modules/aws/aws.adapter";
import { AwsModule } from "../common/modules/aws/aws.module";
import { CacheAdapter } from "../common/modules/cache/cache.adapter";
import { CacheModule } from "../common/modules/cache/cache.module";
import { MetricsModule } from "../metrics/metrics.module";
import { NotificationModule } from "../notifications/notification.module";
import { SharingModule } from "../sharing/sharing.module";
import { MacroSandboxService } from "./application/services/macro-sandbox.service";
// Use Cases
import { AddCompatibleProtocolsUseCase } from "./application/use-cases/add-compatible-protocols/add-compatible-protocols";
import { CreateMacroUseCase } from "./application/use-cases/create-macro/create-macro";
import { DeleteMacroUseCase } from "./application/use-cases/delete-macro/delete-macro";
import { ExecuteMacroBatchUseCase } from "./application/use-cases/execute-macro-batch/execute-macro-batch";
import { ExecuteMacroInlineUseCase } from "./application/use-cases/execute-macro-inline/execute-macro-inline";
import { ExecuteMacroUseCase } from "./application/use-cases/execute-macro/execute-macro";
import { GetMacroUseCase } from "./application/use-cases/get-macro/get-macro";
import { ListCompatibleProtocolsUseCase } from "./application/use-cases/list-compatible-protocols/list-compatible-protocols";
import { ListMacrosUseCase } from "./application/use-cases/list-macros/list-macros";
import { RemoveCompatibleProtocolUseCase } from "./application/use-cases/remove-compatible-protocol/remove-compatible-protocol";
import { UpdateMacroUseCase } from "./application/use-cases/update-macro/update-macro";
// Ports
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { CACHE_PORT } from "./core/ports/cache.port";
import { LAMBDA_PORT } from "./core/ports/lambda.port";
// Repositories
import { MacroProtocolRepository } from "./core/repositories/macro-protocol.repository";
import { MacroSnapshotRepository } from "./core/repositories/macro-snapshot.repository";
import { MacroRepository } from "./core/repositories/macro.repository";
import { MacroWebhookController } from "./presentation/macro-webhook.controller";
// Controllers
import { MacroController } from "./presentation/macro.controller";

@Module({
  imports: [
    MetricsModule,
    AnalyticsModule,
    AwsModule,
    CacheModule,
    SharingModule,
    NotificationModule,
  ],
  controllers: [MacroController, MacroWebhookController],
  providers: [
    SignedInUserThrottlerGuard,
    // Ports and Adapters
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
    {
      provide: LAMBDA_PORT,
      useExisting: AwsAdapter,
    },
    {
      provide: CACHE_PORT,
      useFactory: (cache: Cache) =>
        new CacheAdapter(cache, { prefix: "macro:", ttlMs: 5 * 60 * 1000 }),
      inject: [CACHE_MANAGER],
    },

    // Repositories
    MacroRepository,
    MacroSnapshotRepository,
    MacroProtocolRepository,

    // Macro use cases
    CreateMacroUseCase,
    GetMacroUseCase,
    ListMacrosUseCase,
    UpdateMacroUseCase,
    DeleteMacroUseCase,

    // Macro-Protocol compatibility use cases
    ListCompatibleProtocolsUseCase,
    AddCompatibleProtocolsUseCase,
    RemoveCompatibleProtocolUseCase,

    // Services
    MacroSandboxService,

    // Macro execution use cases
    ExecuteMacroUseCase,
    ExecuteMacroInlineUseCase,
    ExecuteMacroBatchUseCase,
  ],
  exports: [ListMacrosUseCase, MacroRepository, GetMacroUseCase],
})
export class MacroModule {}
