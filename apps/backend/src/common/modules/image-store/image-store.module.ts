import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { AwsModule } from "../aws/aws.module";
import { ImageStoreAdapter } from "./image-store.adapter";
import { ImageProcessingService } from "./services/processing/processing.service";
import { ImageStoreSelfCheckService } from "./services/self-check/self-check.service";

@Module({
  imports: [AwsModule, HttpModule],
  providers: [ImageProcessingService, ImageStoreAdapter, ImageStoreSelfCheckService],
  exports: [ImageStoreAdapter],
})
export class ImageStoreModule {}
