import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { OrcidImportRecord } from "@repo/api/domains/user/orcid-import.schema";
import type {
  SetAffiliationFromRorResponse,
  UserProfileResponse,
} from "@repo/api/domains/user/user.schema";
import type { ErrorResponse } from "@repo/api/shared/errors";
import { accounts, eq, experimentDataOutbox, profiles } from "@repo/database";

import type { RorRecord } from "../../common/modules/ror/services/organizations/organizations.types";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../experiments/application/services/experiment-data-outbox.worker";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { ORCID_PORT } from "../core/ports/orcid.port";
import type { OrcidPort } from "../core/ports/orcid.port";
import { ROR_PORT } from "../core/ports/ror.port";
import type { RorPort } from "../core/ports/ror.port";

/** The application's own code, which an oRPC error carries under `data`. */
const appCode = (body: unknown) => (body as { data?: { code?: string } }).data?.code;

const ROR_ID = "00cb23x68";
const NAME = "Kwame Nkrumah University of Science and Technology";
const TYPED = "Crop physiology lab, Kumasi";
// What the editor opened on: the typed text from beforeEach, with no identifier.
const STARTED_FROM = { expectedAffiliation: TYPED, expectedAffiliationRor: null };
const AFTER_A_PICK = { expectedAffiliation: NAME, expectedAffiliationRor: ROR_ID };
const EMPTY = { expectedAffiliation: null, expectedAffiliationRor: null };

const RECORD: RorRecord = {
  organization: {
    rorId: ROR_ID,
    name: NAME,
    location: "Kumasi, Ghana",
    fill: { type: "university", location: "Kumasi, Ghana", website: "https://www.knust.edu.gh/" },
  },
  status: "active",
};

// ORCID's own fictional example record, offering an affiliation of its own.
const ORCID_ID = "0000-0002-1825-0097";
const ORCID_RECORD: OrcidImportRecord = {
  name: { firstName: "Josiah", lastName: "Carberry" },
  position: null,
  bio: null,
  affiliation: "Wageningen University & Research",
  affiliationRor: "04qw24q55",
  country: null,
  links: [],
  identifiers: [],
  researchInterests: [],
};

describe("UserController affiliation from ROR", () => {
  const testApp = TestHarness.App;
  const pickPath = () => testApp.resolveOrpcPath(contract.users.setAffiliationFromRor);
  let userId: string;
  let port: RorPort;

  const saveProfile = (id: string, body: Record<string, unknown>) =>
    testApp
      .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
      .withAuth(id)
      .send(body)
      .expect(StatusCodes.CREATED);

  const offer = (record: RorRecord = RECORD) =>
    vi.spyOn(port, "readOrganizationAfresh").mockResolvedValue(success(record));

  const pick = (id: string = userId, body: Record<string, unknown> = {}) =>
    testApp
      .put(pickPath())
      .withAuth(id)
      .send({ rorId: ROR_ID, shownName: NAME, ...STARTED_FROM, ...body });

  const row = async (id: string = userId) => {
    const [stored] = await testApp.database
      .select({
        affiliation: profiles.affiliation,
        affiliationRor: profiles.affiliationRor,
        orcidImportedAt: profiles.orcidImportedAt,
      })
      .from(profiles)
      .where(eq(profiles.userId, id));
    return stored;
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    port = testApp.module.get<RorPort>(ROR_PORT);
    userId = await testApp.createTestUser({});
    await saveProfile(userId, { affiliation: TYPED });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("setAffiliationFromRor", () => {
    it("refuses a signed-out caller", async () => {
      const read = offer();

      await testApp
        .put(pickPath())
        .withoutAuth()
        .send({ rorId: ROR_ID, shownName: NAME, ...STARTED_FROM })
        .expect(StatusCodes.UNAUTHORIZED);

      expect(read).not.toHaveBeenCalled();
    });

    it("writes ROR's name and the identifier, which the owner's profile then returns", async () => {
      const read = offer();

      const res: SuperTestResponse<SetAffiliationFromRorResponse> = await pick().expect(
        StatusCodes.OK,
      );

      expect(res.body).toEqual({ affiliation: NAME, affiliationRor: ROR_ID });
      expect(read).toHaveBeenCalledWith(ROR_ID);
      const profile: SuperTestResponse<UserProfileResponse> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id: userId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(profile.body).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });
    });

    it("refuses an identifier that is not one, without reading ROR", async () => {
      const read = offer();

      await pick(userId, { rorId: "https://ror.org/00cb23x68" }).expect(StatusCodes.BAD_REQUEST);

      expect(read).not.toHaveBeenCalled();
    });

    it("answers 403 for a deactivated profile and writes nothing, before a changed affiliation", async () => {
      offer();
      await saveProfile(userId, { activated: false });
      const before = await row();

      await pick().expect(StatusCodes.FORBIDDEN);
      await pick(userId, { expectedAffiliation: "Stale" }).expect(StatusCodes.FORBIDDEN);

      expect(await row()).toEqual(before);
    });

    it("answers 404 with no profile", async () => {
      offer();
      const otherId = await testApp.createTestUser({ createProfile: false });

      const res: SuperTestResponse<ErrorResponse> = await pick(otherId).expect(
        StatusCodes.NOT_FOUND,
      );

      expect(appCode(res.body)).toBe("USER_PROFILE_NOT_FOUND");
      expect(await row(otherId)).toBeUndefined();
    });

    it("answers 404 for a deleted account and writes nothing", async () => {
      offer();
      await testApp
        .delete(testApp.resolveOrpcPath(contract.users.deleteUser, { id: userId }))
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);
      const before = await row();

      await pick().expect(StatusCodes.NOT_FOUND);
      await pick(userId, { expectedAffiliation: "Stale" }).expect(StatusCodes.NOT_FOUND);

      expect(await row()).toEqual(before);
    });

    it("answers 503 when ROR cannot be reached and writes nothing", async () => {
      vi.spyOn(port, "readOrganizationAfresh").mockResolvedValue(
        failure(AppError.unavailable("ROR could not be reached", "ROR_UNAVAILABLE")),
      );

      const res: SuperTestResponse<ErrorResponse> = await pick().expect(
        StatusCodes.SERVICE_UNAVAILABLE,
      );

      expect(appCode(res.body)).toBe("ROR_UNAVAILABLE");
      expect(await row()).toMatchObject({ affiliation: TYPED, affiliationRor: null });
    });

    it("answers 409 and writes nothing when ROR's name is not the one shown", async () => {
      offer({ ...RECORD, organization: { ...RECORD.organization, name: "KNUST" } });

      const res: SuperTestResponse<ErrorResponse> = await pick().expect(StatusCodes.CONFLICT);

      expect(appCode(res.body)).toBe("ROR_RECORD_CHANGED");
      expect(await row()).toMatchObject({ affiliation: TYPED, affiliationRor: null });
    });

    it.each([
      ["affiliation", { expectedAffiliation: "Typed before the import" }],
      ["identifier", { expectedAffiliationRor: "04qw24q55" }],
      ["affiliation, sent as empty", { expectedAffiliation: null }],
    ])(
      "answers 409 with its own code and writes nothing when the stored %s is not the one the pick started from",
      async (_, stale) => {
        const read = offer();
        const before = await row();

        const res: SuperTestResponse<ErrorResponse> = await pick(userId, stale).expect(
          StatusCodes.CONFLICT,
        );

        expect(appCode(res.body)).toBe("AFFILIATION_CHANGED");
        expect(res.body.message).toMatch(/affiliation was changed/);
        expect(read).toHaveBeenCalledWith(ROR_ID);
        expect(await row()).toEqual(before);
      },
    );

    it("writes when the stored affiliation and identifier are the ones the pick started from", async () => {
      offer();
      await pick().expect(StatusCodes.OK);

      await pick(userId, AFTER_A_PICK).expect(StatusCodes.OK);

      expect(await row()).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });
    });

    it("writes when the pick started from no affiliation and none is stored", async () => {
      offer();
      const otherId = await testApp.createTestUser({});

      await pick(otherId, EMPTY).expect(StatusCodes.OK);

      expect(await row(otherId)).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });
    });

    it.each(["expectedAffiliation", "expectedAffiliationRor"])(
      "refuses a body without %s, without reading ROR",
      async (field) => {
        const read = offer();
        const body: Record<string, unknown> = { rorId: ROR_ID, shownName: NAME, ...STARTED_FROM };
        delete body[field];

        await testApp.put(pickPath()).withAuth(userId).send(body).expect(StatusCodes.BAD_REQUEST);

        expect(read).not.toHaveBeenCalled();
        expect(await row()).toMatchObject({ affiliation: TYPED, affiliationRor: null });
      },
    );

    it("owes the contributor record after a pick, and nudges the worker", async () => {
      offer();
      await testApp.database.delete(experimentDataOutbox);
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");

      await pick().expect(StatusCodes.OK);

      expect(await testApp.database.select().from(experimentDataOutbox)).toEqual([
        expect.objectContaining({
          recordType: "contributor",
          recordId: userId,
          experimentId: null,
        }),
      ]);
      expect(nudge).toHaveBeenCalledTimes(1);
    });
  });

  describe("the throttle", () => {
    // One address for everyone, as an office or a field site sends it.
    const ADDRESS = "198.51.100.7, 70.132.0.1";

    it("allows thirty picks a minute per person, then answers 429", async () => {
      offer();
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const startedFrom = i === 0 ? STARTED_FROM : AFTER_A_PICK;
        statuses.push((await pick(userId, startedFrom).set("X-Forwarded-For", ADDRESS)).status);
      }

      expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(StatusCodes.OK));
      expect(statuses[30]).toBe(StatusCodes.TOO_MANY_REQUESTS);

      const otherId = await testApp.createTestUser({});
      expect((await pick(otherId, EMPTY).set("X-Forwarded-For", ADDRESS)).status).toBe(
        StatusCodes.OK,
      );
    });
  });

  describe("the affiliation's identifier after a pick", () => {
    let orcidPort: OrcidPort;

    const connectOrcid = () =>
      testApp.database
        .insert(accounts)
        .values({ userId, providerId: "orcid", accountId: ORCID_ID });

    const importAffiliation = () => {
      vi.spyOn(orcidPort, "readImport").mockResolvedValue(
        success({ record: ORCID_RECORD, notes: [] }),
      );
      return testApp
        .post(testApp.resolveOrpcPath(contract.users.importFromOrcid))
        .withAuth(userId)
        .send({ fields: ["affiliation"], shown: ORCID_RECORD })
        .expect(StatusCodes.OK);
    };

    beforeEach(() => {
      orcidPort = testApp.module.get<OrcidPort>(ORCID_PORT);
      offer();
    });

    it("is cleared by a later save of different text", async () => {
      await pick().expect(StatusCodes.OK);

      await saveProfile(userId, { affiliation: "KNUST" });

      expect(await row()).toMatchObject({ affiliation: "KNUST", affiliationRor: null });
    });

    it("is kept by a later save of the same text", async () => {
      await pick().expect(StatusCodes.OK);

      await saveProfile(userId, { affiliation: NAME });

      expect(await row()).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });
    });

    it("is not moved by one sent through the profile save", async () => {
      await pick().expect(StatusCodes.OK);

      await saveProfile(userId, { bio: "Changed", affiliationRor: "04qw24q55" });
      expect(await row()).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });

      await saveProfile(userId, { affiliation: NAME, affiliationRor: "04qw24q55" });
      expect(await row()).toMatchObject({ affiliation: NAME, affiliationRor: ROR_ID });

      await saveProfile(userId, { affiliation: "Elsewhere", affiliationRor: "04qw24q55" });
      expect(await row()).toMatchObject({ affiliation: "Elsewhere", affiliationRor: null });
    });

    it("is replaced, with the text, by a later ORCID import", async () => {
      await pick().expect(StatusCodes.OK);
      await connectOrcid();

      await importAffiliation();

      expect(await row()).toMatchObject({
        affiliation: "Wageningen University & Research",
        affiliationRor: "04qw24q55",
      });
    });

    it("replaces both after an ORCID import, leaving the import date as it was", async () => {
      await connectOrcid();
      await importAffiliation();
      const imported = await row();
      expect(imported.orcidImportedAt).not.toBeNull();

      await pick(userId, {
        expectedAffiliation: ORCID_RECORD.affiliation,
        expectedAffiliationRor: ORCID_RECORD.affiliationRor,
      }).expect(StatusCodes.OK);

      expect(await row()).toEqual({
        affiliation: NAME,
        affiliationRor: ROR_ID,
        orcidImportedAt: imported.orcidImportedAt,
      });
    });
  });
});
