import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { OrcidAdapter } from "./orcid.adapter";
import { OrcidConfigService } from "./services/config/config.service";
import { OrcidRecordsService } from "./services/records/records.service";

@Module({
  imports: [HttpModule.register({ maxRedirects: 5 })],
  providers: [OrcidConfigService, OrcidRecordsService, OrcidAdapter],
  exports: [OrcidAdapter],
})
export class OrcidAdapterModule {}
