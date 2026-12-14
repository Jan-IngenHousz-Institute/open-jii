import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { CacheModule } from "../cache/cache.module";
import { RorAdapter } from "./ror.adapter";
import { RorOrganizationsService } from "./services/organizations/organizations.service";

@Module({
  imports: [HttpModule.register({ maxRedirects: 5 }), CacheModule],
  providers: [RorOrganizationsService, RorAdapter],
  exports: [RorAdapter],
})
export class RorAdapterModule {}
