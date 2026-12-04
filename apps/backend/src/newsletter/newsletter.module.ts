import { Module } from "@nestjs/common";

import { ClientIpThrottlerGuard } from "../common/guards/client-ip-throttler.guard";
import { UserModule } from "../users/user.module";
import { NewsletterQueueModule } from "./newsletter-queue.module";
import { NewsletterSubscribeController } from "./presentation/newsletter-subscribe.controller";
import { NewsletterController } from "./presentation/newsletter.controller";

@Module({
  imports: [NewsletterQueueModule, UserModule],
  controllers: [NewsletterController, NewsletterSubscribeController],
  providers: [ClientIpThrottlerGuard],
})
export class NewsletterModule {}
