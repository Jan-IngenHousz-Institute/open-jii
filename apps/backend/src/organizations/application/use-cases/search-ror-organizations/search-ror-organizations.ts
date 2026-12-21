import { Inject, Injectable } from "@nestjs/common";

import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";

@Injectable()
export class SearchRorOrganizationsUseCase {
  constructor(
    @Inject(ROR_PORT)
    private readonly rorPort: RorPort,
  ) {}

  execute(query: string, options?: { fresh?: boolean }): Promise<Result<RorSearchItem[]>> {
    return this.rorPort.searchOrganizations(query, options);
  }
}
