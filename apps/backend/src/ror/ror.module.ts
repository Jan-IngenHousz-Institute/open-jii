import { Module } from "@nestjs/common";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
import { RorAdapter } from "../common/modules/ror/ror.adapter";
import { RorAdapterModule } from "../common/modules/ror/ror.module";
import { GetRorOrganizationUseCase } from "./application/use-cases/get-ror-organization/get-ror-organization";
import { SearchRorOrganizationsUseCase } from "./application/use-cases/search-ror-organizations/search-ror-organizations";
import { ROR_PORT } from "./core/ports/ror.port";
import { RorController } from "./presentation/ror.controller";

/** Reads over the Research Organization Registry for any signed-in person. */
@Module({
  imports: [RorAdapterModule],
  controllers: [RorController],
  providers: [
    { provide: ROR_PORT, useExisting: RorAdapter },
    SearchRorOrganizationsUseCase,
    GetRorOrganizationUseCase,
    SignedInUserThrottlerGuard,
  ],
})
export class RorModule {}
