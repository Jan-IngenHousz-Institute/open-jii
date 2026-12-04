import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ScheduleModule } from "@nestjs/schedule";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCError, ORPCModule } from "@orpc/nest";
import { experimental_RethrowHandlerPlugin as RethrowHandlerPlugin } from "@orpc/server/plugins";
import { AuthModule as BetterAuthModule } from "@thallesp/nestjs-better-auth";
import { randomUUID } from "crypto";
import { LoggerModule } from "nestjs-pino";

import { pinoConfig } from "@repo/analytics";
import { auth } from "@repo/auth/server";

import { AuthorizationModule } from "./authorization/authorization.module";
import analyticsConfig from "./common/config/analytics.config";
import apiConfig from "./common/config/api.config";
import awsConfig from "./common/config/aws.config";
import { jsonOutsideMcp, urlencodedOutsideMcp } from "./common/config/body-parser";
import corsConfig from "./common/config/cors.config";
import databaseConfig from "./common/config/database.config";
import databricksConfig from "./common/config/databricks.config";
import emailConfig from "./common/config/email.config";
import githubConfig from "./common/config/github.config";
import healthConfig from "./common/config/health.config";
import mailchimpConfig from "./common/config/mailchimp.config";
import notificationConfig from "./common/config/notification.config";
import servingStoreConfig from "./common/config/serving-store.config";
import { DatabaseModule } from "./common/database/database.module";
import { SessionGuard } from "./common/guards/session.guard";
import { CompressionMiddleware } from "./common/middleware/compression.middleware";
import { AnalyticsModule } from "./common/modules/analytics/analytics.module";
import { ErrorContextInterceptor } from "./common/modules/analytics/services/errors/error-context.interceptor";
import { ErrorReportingFilter } from "./common/modules/analytics/services/errors/error-reporting.filter";
import { OrpcErrorInterceptor } from "./common/modules/analytics/services/errors/orpc-error.interceptor";
import { ExperimentModule } from "./experiments/experiment.module";
import { HealthModule } from "./health/health.module";
import { IotModule } from "./iot/iot.module";
import { MacroModule } from "./macros/macro.module";
import { OpenJiiMcpModule } from "./mcp/mcp.module";
import { MetricsModule } from "./metrics/metrics.module";
import { NewsletterModule } from "./newsletter/newsletter.module";
import { NotificationModule } from "./notifications/notification.module";
import { OrganizationModule } from "./organizations/organization.module";
import { ProtocolModule } from "./protocols/protocol.module";
import { SearchModule } from "./search/search.module";
import { SharingModule } from "./sharing/sharing.module";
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
        healthConfig,
        servingStoreConfig,
        corsConfig,
      ],
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        ...pinoConfig,
        name: "backend",
        autoLogging: false,
        // The load balancer's trace id when there is one, so a request is one id across tasks, its
        // log lines and its error report.
        genReqId: (request) => {
          const traceId = request.headers["x-amzn-trace-id"];
          return typeof traceId === "string" ? traceId : randomUUID();
        },
      },
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    // The module would register AuthGuard globally as well, and each registration reads the session.
    BetterAuthModule.forRoot({
      auth,
      disableGlobalAuthGuard: true,
      bodyParser: {
        json: { type: jsonOutsideMcp },
        urlencoded: { type: urlencodedOutsideMcp },
      },
    }),
    ORPCModule.forRootAsync({
      imports: [AnalyticsModule],
      inject: [OrpcErrorInterceptor],
      useFactory: (errors: OrpcErrorInterceptor) => ({
        interceptors: [errors.intercept],
        plugins: [new RethrowHandlerPlugin({ filter: (error) => !(error instanceof ORPCError) })],
      }),
    }),
    AnalyticsModule,
    AuthorizationModule,
    VisibilityModule,
    DatabaseModule,
    ExperimentModule,
    IotModule,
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
