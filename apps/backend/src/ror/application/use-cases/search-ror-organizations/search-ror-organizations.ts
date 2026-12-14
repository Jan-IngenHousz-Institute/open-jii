import { Inject, Injectable } from "@nestjs/common";

import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";

@Injectable()
export class SearchRorOrganizationsUseCase {
  constructor(
    @Inject(ROR_PORT)
    private readonly rorPort: RorPort,
  ) {}

  execute(query: string): Promise<Result<RorOrganization[]>> {
    return this.rorPort.searchOrganizations(query);
  }
}
