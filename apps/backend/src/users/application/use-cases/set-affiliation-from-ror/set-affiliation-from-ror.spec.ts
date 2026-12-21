import { StatusCodes } from "http-status-codes";

import type { OrcidImportRecord } from "@repo/api/domains/user/orcid-import.schema";
import { accounts, eq, profiles } from "@repo/database";

import type { RorRecord } from "../../../../common/modules/ror/services/organizations/organizations.types";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ORCID_PORT } from "../../../core/ports/orcid.port";
import type { OrcidPort } from "../../../core/ports/orcid.port";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";
import { CreateUserProfileUseCase } from "../create-user-profile/create-user-profile";
import { ImportFromOrcidUseCase } from "../import-from-orcid/import-from-orcid";
import { SetAffiliationFromRorUseCase } from "./set-affiliation-from-ror";

const ROR_ID = "00cb23x68";
const NAME = "Kwame Nkrumah University of Science and Technology";
const TYPED = "Typed by hand";
// A pick made from the editor as beforeEach leaves the profile.
const PICK = {
  rorId: ROR_ID,
  shownName: NAME,
  expectedAffiliation: TYPED,
  expectedAffiliationRor: null,
};

// ORCID's own fictional example record, offering an affiliation of its own.
const ORCID_ID = "0000-0002-1825-0097";
const ORCID_RECORD: OrcidImportRecord = {
  name: null,
  position: null,
  bio: null,
  affiliation: "Wageningen University & Research",
  affiliationRor: "04qw24q55",
  country: null,
  links: [],
  identifiers: [],
  researchInterests: [],
};

function record(overrides: { name?: string; status?: string } = {}): RorRecord {
  return {
    organization: {
      rorId: ROR_ID,
      name: overrides.name ?? NAME,
      location: "Kumasi, Ghana",
      fill: { type: "university", location: "Kumasi, Ghana", website: "https://www.knust.edu.gh/" },
    },
    status: overrides.status ?? "active",
  };
}

describe("SetAffiliationFromRorUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: SetAffiliationFromRorUseCase;
  let port: RorPort;
  let userId: string;

  const offer = (read: RorRecord = record()) =>
    vi.spyOn(port, "getOrganization").mockResolvedValue(success(read));

  const row = async () => {
    const [stored] = await testApp.database
      .select({ affiliation: profiles.affiliation, affiliationRor: profiles.affiliationRor })
      .from(profiles)
      .where(eq(profiles.userId, userId));
    return stored;
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(SetAffiliationFromRorUseCase);
    port = testApp.module.get<RorPort>(ROR_PORT);
    userId = await testApp.createTestUser({});
    await testApp.database
      .update(profiles)
      .set({ affiliation: TYPED })
      .where(eq(profiles.userId, userId));
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("writes ROR's name and the identifier from its own read of an active record", async () => {
    const read = offer();

    const result = await useCase.execute(userId, PICK);

    assertSuccess(result);
    expect(result.value).toEqual({ affiliation: NAME, affiliationRor: ROR_ID });
    expect(read).toHaveBeenCalledWith(ROR_ID);
    expect(await row()).toEqual({ affiliation: NAME, affiliationRor: ROR_ID });
  });

  it("takes a name exactly as long as an affiliation holds", async () => {
    const name = "x".repeat(200);
    offer(record({ name }));

    const result = await useCase.execute(userId, { ...PICK, shownName: name });

    assertSuccess(result);
    expect(await row()).toEqual({ affiliation: name, affiliationRor: ROR_ID });
  });

  it.each(["inactive", "withdrawn"])(
    "refuses a record that is %s and writes nothing",
    async (status) => {
      offer(record({ status }));

      const result = await useCase.execute(userId, PICK);

      assertFailure(result);
      expect(result.error).toMatchObject({
        statusCode: StatusCodes.BAD_REQUEST,
        code: ErrorCodes.ROR_RECORD_NOT_ACTIVE,
      });
      expect(await row()).toEqual({ affiliation: TYPED, affiliationRor: null });
    },
  );

  it.each([
    [
      "not found",
      AppError.notFound("ROR has no such record", ErrorCodes.ROR_RECORD_NOT_FOUND),
      StatusCodes.NOT_FOUND,
    ],
    [
      "unavailable",
      AppError.unavailable("ROR could not be reached", ErrorCodes.ROR_UNAVAILABLE),
      StatusCodes.SERVICE_UNAVAILABLE,
    ],
  ])("passes a %s read through and writes nothing", async (_, error, statusCode) => {
    vi.spyOn(port, "getOrganization").mockResolvedValue(failure(error));

    const result = await useCase.execute(userId, PICK);

    assertFailure(result);
    expect(result.error).toMatchObject({ statusCode, code: error.code });
    expect(await row()).toEqual({ affiliation: TYPED, affiliationRor: null });
  });

  it("refuses with 409 a name other than the one the caller was shown, and writes nothing", async () => {
    offer(record({ name: "KNUST" }));

    const result = await useCase.execute(userId, PICK);

    assertFailure(result);
    expect(result.error).toMatchObject({
      statusCode: StatusCodes.CONFLICT,
      code: ErrorCodes.ROR_RECORD_CHANGED,
    });
    expect(await row()).toEqual({ affiliation: TYPED, affiliationRor: null });
  });

  it("refuses a name longer than an affiliation holds, and writes nothing", async () => {
    const name = "x".repeat(201);
    offer(record({ name }));

    const result = await useCase.execute(userId, { ...PICK, shownName: name });

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(await row()).toEqual({ affiliation: TYPED, affiliationRor: null });
  });

  describe("with ROR's answer held until the affiliation was saved by another path", () => {
    let release: (read: Result<RorRecord>) => void;

    // Starts a pick whose ROR read answers only when released.
    const startHeldPick = () => {
      const asked = vi.spyOn(port, "getOrganization").mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const pick = useCase.execute(userId, PICK);
      expect(asked).toHaveBeenCalledWith(ROR_ID);
      return pick;
    };

    it("refuses with 409 a pick that started before an ORCID import, leaving the import", async () => {
      await testApp.database
        .insert(accounts)
        .values({ userId, providerId: "orcid", accountId: ORCID_ID });
      vi.spyOn(testApp.module.get<OrcidPort>(ORCID_PORT), "readImport").mockResolvedValue(
        success({ record: ORCID_RECORD, notes: [] }),
      );
      const pick = startHeldPick();

      assertSuccess(
        await testApp.module
          .get(ImportFromOrcidUseCase)
          .execute(userId, { fields: ["affiliation"], shown: ORCID_RECORD }),
      );
      release(success(record()));
      const result = await pick;

      assertFailure(result);
      expect(result.error).toMatchObject({
        statusCode: StatusCodes.CONFLICT,
        code: ErrorCodes.AFFILIATION_CHANGED,
      });
      expect(await row()).toEqual({
        affiliation: ORCID_RECORD.affiliation,
        affiliationRor: ORCID_RECORD.affiliationRor,
      });
    });

    it("refuses with 409 a pick that started before a typed save, leaving the typed text", async () => {
      const pick = startHeldPick();

      assertSuccess(
        await testApp.module
          .get(CreateUserProfileUseCase)
          .execute({ affiliation: "Crop physiology lab, Kumasi" }, userId),
      );
      release(success(record()));
      const result = await pick;

      assertFailure(result);
      expect(result.error).toMatchObject({
        statusCode: StatusCodes.CONFLICT,
        code: ErrorCodes.AFFILIATION_CHANGED,
      });
      expect(await row()).toEqual({
        affiliation: "Crop physiology lab, Kumasi",
        affiliationRor: null,
      });
    });
  });
});
