// OJD-2085 evaluation glue: main.ts bound to loopback. Under NODE_ENV=test it adds the assistant module itself.
import { Module } from "@nestjs/common";
import type { ConfigType } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Logger } from "nestjs-pino";

import { AppModule } from "../app.module";
import { configureJsonBodyParser } from "../common/config/body-parser";
import corsConfig from "../common/config/cors.config";
import { SingleReplyExpressAdapter } from "../common/http/single-reply-express.adapter";
import { assistantWithApp } from "./databricks-runtime";

@Module({ imports: [AppModule, assistantWithApp] })
class EvalModule {}

async function bootstrap() {
  const env = process.env.NODE_ENV;
  if (env !== "test" && env !== "development")
    throw new Error("eval-main runs only in test or development");
  // In development AppModule already imports the assistant module.
  const root = env === "test" ? EvalModule : AppModule;
  const app = await NestFactory.create<NestExpressApplication>(
    root,
    new SingleReplyExpressAdapter(),
    {
      bodyParser: false,
    },
  );
  configureJsonBodyParser(app);
  app.useLogger(app.get(Logger));
  const cors = app.get<ConfigType<typeof corsConfig>>(corsConfig.KEY);
  if (cors.enabled) app.enableCors(cors.options);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3020, "127.0.0.1");
}

void bootstrap();
