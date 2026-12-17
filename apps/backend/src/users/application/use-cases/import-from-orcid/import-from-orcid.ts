import { Injectable, Logger } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";

import { importedLinks } from "@repo/api/domains/user/orcid-import.schema";
import type {
  ImportFromOrcidBody,
  ImportFromOrcidResponse,
  OrcidImportField,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";
import type { ProfileLink } from "@repo/api/domains/user/user.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { CreateUserProfileDto, OrcidImport } from "../../../core/models/user.model";
import { SaveUserProfileService } from "../../services/save-user-profile/save-user-profile";
import { GetOrcidImportUseCase } from "../get-orcid-import/get-orcid-import";

/** Whether the fresh record still offers, for `field`, exactly what the caller was shown. */
function offersWhatWasShown(
  field: OrcidImportField,
  fresh: OrcidImportRecord,
  shown: OrcidImportRecord,
): boolean {
  switch (field) {
    case "name":
      return fresh.name !== null && isDeepStrictEqual(fresh.name, shown.name);
    case "affiliation":
      return (
        fresh.affiliation !== null &&
        fresh.affiliation === shown.affiliation &&
        fresh.affiliationRor === shown.affiliationRor
      );
    case "links":
    case "identifiers":
    case "researchInterests":
      return fresh[field].length > 0 && isDeepStrictEqual(fresh[field], shown[field]);
    default:
      return fresh[field] !== null && fresh[field] === shown[field];
  }
}

/**
 * Copies the named fields from the caller's ORCID record into their profile. The values come
 * from the backend's own fresh read, never from the body; `shown` only refuses a write of
 * values the caller did not see, the links included as the import would write them.
 */
@Injectable()
export class ImportFromOrcidUseCase {
  private readonly logger = new Logger(ImportFromOrcidUseCase.name);

  constructor(
    private readonly getOrcidImport: GetOrcidImportUseCase,
    private readonly saveUserProfile: SaveUserProfileService,
  ) {}

  async execute(
    userId: string,
    body: ImportFromOrcidBody,
  ): Promise<Result<ImportFromOrcidResponse>> {
    const { fields, shown, expectedLinks, expectedResearchInterests } = body;
    const ticked = (field: OrcidImportField) => fields.includes(field);
    const writesLinks = ticked("links") || ticked("identifiers");
    if (
      (writesLinks && expectedLinks === undefined) ||
      (ticked("researchInterests") && expectedResearchInterests === undefined)
    ) {
      return failure(AppError.badRequest("A list import needs the list the caller was shown"));
    }

    const read = await this.getOrcidImport.read(userId);
    if (read.isFailure()) {
      return read;
    }
    const { orcidId, preview } = read.value;
    const { record } = preview;

    const changed: string[] = fields.filter((field) => !offersWhatWasShown(field, record, shown));
    let links: ProfileLink[] | undefined;
    if (writesLinks && expectedLinks !== undefined) {
      // Which saved links stay depends on the identifiers too, so the whole result is compared.
      const linkTicks = { links: ticked("links"), identifiers: ticked("identifiers") };
      links = importedLinks(expectedLinks, record, linkTicks);
      if (!isDeepStrictEqual(links, importedLinks(expectedLinks, shown, linkTicks))) {
        changed.push("the links it would write");
      }
    }
    if (changed.length > 0) {
      return failure(
        AppError.conflict(
          `The ORCID record has changed: ${changed.join(", ")}`,
          ErrorCodes.ORCID_RECORD_CHANGED,
        ),
      );
    }

    const importedAt = new Date();
    const data: CreateUserProfileDto = {};
    const imported: OrcidImport = { orcidId, orcidImportedAt: importedAt };
    if (ticked("name") && record.name) {
      data.firstName = record.name.firstName;
      data.lastName = record.name.lastName;
    }
    if (ticked("position")) data.position = record.position;
    if (ticked("bio")) data.bio = record.bio;
    if (ticked("country")) data.country = record.country;
    if (ticked("affiliation")) {
      data.affiliation = record.affiliation;
      imported.affiliationRor = record.affiliationRor;
    }
    if (links !== undefined) {
      data.links = links;
      data.expectedLinks = expectedLinks;
    }
    if (ticked("researchInterests")) {
      data.researchInterests = record.researchInterests;
      data.expectedResearchInterests = expectedResearchInterests;
    }

    const saved = await this.saveUserProfile.save(userId, data, imported);
    if (saved.isFailure()) {
      return saved;
    }

    this.logger.log({
      msg: "Profile imported from ORCID",
      operation: "importFromOrcid",
      userId,
      fields,
      status: "success",
    });
    return success({ importedAt: importedAt.toISOString(), fields });
  }
}
