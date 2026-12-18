import { Inject, Injectable } from "@nestjs/common";

import type { RorOrganization } from "@repo/api/domains/organization/organization.schema";

import { Result, success } from "../../../../common/utils/fp-utils";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";

/** Whatever the record's status: a linked record that ROR later withdrew still shows. */
@Injectable()
export class GetRorOrganizationUseCase {
  constructor(
    @Inject(ROR_PORT)
    private readonly rorPort: RorPort,
  ) {}

  async execute(rorId: string): Promise<Result<RorOrganization>> {
    const result = await this.rorPort.getOrganization(rorId);
    if (result.isFailure()) {
      return result;
    }

    return success(result.value.organization);
  }
}
