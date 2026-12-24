import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ScheduleModule } from "@nestjs/schedule";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCModule } from "@orpc/nest";
import { ORPCError } from "@orpc/server";
import { RethrowHandlerPlugin } from "@orpc/server/plugins";
import { LoggerModule } from "nestjs-pino";

import { AssistantModule } from "./assistant/assistant.module";
import { AuthorizationModule } from "./authorization/authorization.module";
import analyticsConfig from "./common/config/analytics.config";
import apiConfig from "./common/config/api.config";
import awsConfig from "./common/config/aws.config";
import { backendPinoHttpOptions } from "./common/config/backend-logger";
import corsConfig from "./common/config/cors.config";
import databaseConfig from "./common/config/database.config";
import databricksConfig from "./common/config/databricks.config";
import emailConfig from "./common/config/email.config";
import githubConfig from "./common/config/github.config";
import healthConfig from "./common/config/health.config";
import libraryConfig from "./common/config/library.config";
import mailchimpConfig from "./common/config/mailchimp.config";
import notificationConfig from "./common/config/notification.config";
import orcidConfig from "./common/config/orcid.config";
import servingStoreConfig from "./common/config/serving-store.config";
import { DatabaseModule } from "./common/database/database.module";
import { SessionGuard } from "./common/guards/session.guard";
import { CompressionMiddleware } from "./common/middleware/compression.middleware";
import { AnalyticsModule } from "./common/modules/analytics/analytics.module";
import { ErrorContextInterceptor } from "./common/modules/analytics/services/errors/error-context.interceptor";
import { ErrorReportingFilter } from "./common/modules/analytics/services/errors/error-reporting.filter";
import { OrpcErrorInterceptor } from "./common/modules/analytics/services/errors/orpc-error.interceptor";
import { backendAuthModule } from "./common/modules/auth/auth.module";
import { OpenJiiMcpModule } from "./common/modules/mcp/mcp.module";
import { legacyOpenAPI } from "./common/utils/openapi-compat";
import { ExperimentModule } from "./experiments/experiment.module";
import { HealthModule } from "./health/health.module";
import { IotModule } from "./iot/iot.module";
import { LibraryModule } from "./library/library.module";
import { MacroModule } from "./macros/macro.module";
import { MetricsModule } from "./metrics/metrics.module";
import { NewsletterModule } from "./newsletter/newsletter.module";
import { NotificationModule } from "./notifications/notification.module";
import { OrganizationModule } from "./organizations/organization.module";
import { ProtocolModule } from "./protocols/protocol.module";
import { SearchModule } from "./search/search.module";
import { SharingModule } from "./sharing/sharing.module";
import { AgentWritesModule } from "./users/agent-writes.module";
import { UserToolsModule } from "./users/user-tools.module";
import { UserModule } from "./users/user.module";
import { VisibilityModule } from "./visibility/visibility.module";
import { VisitModule } from "./visits/visit.module";
import { WorkbookModule } from "./workbooks/workbook.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        databaseConfig,
        databricksConfig,
        awsConfig,
        apiConfig,
        emailConfig,
        mailchimpConfig,
        notificationConfig,
        analyticsConfig,
        githubConfig,
        orcidConfig,
        healthConfig,
        servingStoreConfig,
        corsConfig,
        libraryConfig,
      ],
    }),
    LoggerModule.forRoot({ pinoHttp: backendPinoHttpOptions }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    backendAuthModule,
    ORPCModule.forRootAsync({
      imports: [AnalyticsModule],
      inject: [OrpcErrorInterceptor],
      useFactory: (errors: OrpcErrorInterceptor) => ({
        clientInterceptors: [errors.intercept],
        ...legacyOpenAPI,
        plugins: [new RethrowHandlerPlugin({ filter: (error) => !(error instanceof ORPCError) })],
      }),
    }),
    AnalyticsModule,
    AuthorizationModule,
    AgentWritesModule,
    AssistantModule,
    VisibilityModule,
    DatabaseModule,
    ExperimentModule,
    IotModule,
    LibraryModule,
    MacroModule,
    OpenJiiMcpModule,
    MetricsModule,
    NewsletterModule,
    NotificationModule,
    OrganizationModule,
    ProtocolModule,
    SearchModule,
    SharingModule,
    UserModule,
    UserToolsModule,
    VisitModule,
    WorkbookModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: SessionGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ErrorContextInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: ErrorReportingFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CompressionMiddleware).forRoutes("{*path}");
  }
}
