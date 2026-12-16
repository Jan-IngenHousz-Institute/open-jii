import { Injectable } from "@nestjs/common";

import { success } from "../../utils/fp-utils";
import type { Result } from "../../utils/fp-utils";
import { OrcidRecordsService } from "./services/records/records.service";
import type { OrcidImportRead } from "./services/records/records.types";
import { toOrcidImport } from "./services/records/to-orcid-import";

@Injectable()
export class OrcidAdapter {
  constructor(private readonly recordsService: OrcidRecordsService) {}

  async readImport(orcidId: string): Promise<Result<OrcidImportRead>> {
    const read = await this.recordsService.read(orcidId);
    if (read.isFailure()) {
      return read;
    }
    const today = new Date(this.recordsService.now());
    return success(toOrcidImport(read.value.person, read.value.employments, today));
  }
}
