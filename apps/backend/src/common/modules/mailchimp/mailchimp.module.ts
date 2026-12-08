import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { MailchimpConfigService } from "./config/config.service";
import { MailchimpAdapter } from "./mailchimp.adapter";

@Module({
  // Its calls sit inside requests a person waits on, such as an email change.
  imports: [HttpModule.register({ timeout: 30000 })],
  providers: [MailchimpAdapter, MailchimpConfigService],
  exports: [MailchimpAdapter],
})
export class MailchimpModule {}
