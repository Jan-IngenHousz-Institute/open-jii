import { Injectable } from "@nestjs/common";

import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";

import type { Result } from "../../utils/fp-utils";
import { RorOrganizationsService } from "./services/organizations/organizations.service";
import type { RorRecord } from "./services/organizations/organizations.types";

@Injectable()
export class RorAdapter {
  constructor(private readonly organizationsService: RorOrganizationsService) {}

  searchOrganizations(query: string): Promise<Result<RorSearchItem[]>> {
    return this.organizationsService.search(query);
  }

  getOrganization(rorId: string): Promise<Result<RorRecord>> {
    return this.organizationsService.getRecord(rorId);
  }

  readOrganizationAfresh(rorId: string): Promise<Result<RorRecord>> {
    return this.organizationsService.getRecord(rorId, { fresh: true });
  }

  forgetCachedSearches(): Promise<void> {
    return this.organizationsService.forgetSearches();
  }
}
