import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { ROR_CACHE, createRorCache } from "./ror-cache";
import { RorAdapter } from "./ror.adapter";
import { RorOrganizationsService } from "./services/organizations/organizations.service";

@Module({
  imports: [HttpModule.register({ maxRedirects: 5 })],
  providers: [
    { provide: ROR_CACHE, useFactory: createRorCache },
    RorOrganizationsService,
    RorAdapter,
  ],
  exports: [RorAdapter],
})
export class RorAdapterModule {}
